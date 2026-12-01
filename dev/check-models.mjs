import { pathToFileURL } from 'node:url';

/** Run the same minimal probe for each deployed model, using the application's gateway keys. */
export async function checkModels({ models, gateway, adminKey, callerKey, fetcher = fetch }) {
  const request = (path, payload, key = callerKey, timeout = 15000) => fetcher(
    new URL(path, gateway), {
      headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' },
      ...(payload ? { method: 'POST', body: JSON.stringify(payload) } : {}),
      signal: AbortSignal.timeout(timeout)
    }
  );
  if (!adminKey && !callerKey) return { gateway: 'GATEWAY_NOT_CONFIGURED', models: [] };
  let live;
  try { live = await request(adminKey ? '/model/info' : '/health/liveliness', undefined, adminKey || callerKey, 5000); }
  catch (error) { return { gateway: networkFailure(error), models: [] }; }
  if (!live.ok) return { gateway: httpFailure(live.status), models: [] };
  let registered;
  if (adminKey) {
    const body = await live.json().catch(() => null);
    if (!Array.isArray(body?.data)) return { gateway: 'INVALID_GATEWAY_RESPONSE', models: [] };
    registered = new Set(body.data.map(row => row.model_name));
  }

  const results = new Array(models.length);
  // A small worker pool prevents startup probes from flooding a provider with many deployments.
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(4, models.length) }, async () => {
    while (next < models.length) {
      const index = next++;
      const model = models[index];
      let status = 'NOT_SYNCED';
      if (model.connection && !model.pending) {
        const alias = 'dlc-' + model.tenant + '-' + model.connection;
        status = registered && !registered.has(alias) ? 'MISSING_DEPLOYMENT' : await probe(model, alias);
      }
      results[index] = { name: model.name, status };
    }
  }));
  return { gateway: 'OK', models: results };

  async function probe(model, alias) {
    const embedding = model.kind === 'embedding';
    const path = embedding ? '/v1/embeddings' : '/v1/chat/completions';
    const payload = { model: alias, num_retries: 0, disable_fallbacks: true, ...(embedding
      ? { input: ['AI DLC synthetic startup check'] }
      : {
          messages: [{ role: 'system', content: 'Reply with OK.' }, { role: 'user', content: 'DLC connection test' }],
          max_tokens: 128,
          ...(model.kimi ? { reasoning_effort: 'low' } : {}),
          ...(model.deepSeek ? { extra_body: { thinking: { type: 'disabled' } } } : {})
        }) };
    try {
      let response = await request(path, payload, callerKey || adminKey, model.kimi ? 25000 : 15000);
      if ([500, 502, 503].includes(response.status)) {
        await response.body?.cancel().catch(() => undefined);
        response = await request(path, payload, callerKey || adminKey, model.kimi ? 25000 : 15000);
      }
      if (!response.ok) return httpFailure(response.status);
      const body = await response.json().catch(() => null);
      const vector = body?.data?.[0]?.embedding;
      return (embedding ? Array.isArray(vector) && vector.length && vector.every(Number.isFinite)
        : typeof body?.choices?.[0]?.message?.content === 'string' && body.choices[0].message.content.trim())
        ? 'OK' : 'EMPTY_MODEL_OUTPUT';
    } catch (error) { return networkFailure(error); }
  }
}

const httpFailure = status => ({
  401: 'AUTHENTICATION_FAILED', 402: 'INSUFFICIENT_BALANCE', 403: 'ACCESS_DENIED', 404: 'MODEL_OR_ENDPOINT_NOT_FOUND',
  408: 'TIMEOUT', 429: 'RATE_LIMITED', 504: 'TIMEOUT'
})[status] ?? 'HTTP_' + status;
const networkFailure = error => error?.name === 'TimeoutError' || error?.name === 'AbortError' ? 'TIMEOUT' : 'CONNECTION_FAILED';

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    let text = '';
    for await (const chunk of process.stdin.setEncoding('utf8')) text += chunk;
    const models = JSON.parse(text);
    const { gateway, models: results } = await checkModels({
      models, gateway: process.env.DLC_AI_GATEWAY_URL,
      adminKey: process.env.DLC_AI_GATEWAY_ADMIN_KEY, callerKey: process.env.DLC_AI_GATEWAY_CALLER_KEY
    });
    console.log('[' + gateway + '] AI gateway');
    for (const row of results) console.log('[' + row.status + '] ' + row.name.replace(/[\u0000-\u001f\u007f]/g, ' '));
    if (gateway === 'OK' && results.length === 0) console.log('[NO_MODELS] No enabled models are configured.');
    process.exitCode = gateway === 'OK' && results.length > 0 && results.every(row => row.status === 'OK') ? 0 : 2;
  } catch {
    console.log('[CHECK_FAILED] Model startup verification could not read the local configuration.');
    process.exitCode = 2;
  }
}
