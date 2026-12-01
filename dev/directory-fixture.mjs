import { createServer } from 'node:http'

const tenant = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const client = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const origin = 'http://127.0.0.1:49160'
const company = '目录验收公司'
const people = [
  { id: '11111111-1111-4111-8111-111111111111', userPrincipalName: 'dirfixture1@example.invalid', displayName: '目录验收人员一',
    mail: 'dirfixture1@example.invalid', companyName: company, department: '交付部', jobTitle: '交付工程师', accountEnabled: true, userType: 'Member' },
  { id: '22222222-2222-4222-8222-222222222222', userPrincipalName: 'dirfixture2@example.invalid', displayName: '目录验收人员二',
    mail: 'dirfixture2@example.invalid', companyName: company, department: '测试部', jobTitle: '测试工程师', accountEnabled: false, userType: 'Member' }
]

createServer(async (request, response) => {
  const send = (code, body) => response.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(body))
  const url = new URL(request.url, origin)
  if (url.pathname === '/health') return send(200, {})
  if (url.pathname === '/' + tenant + '/oauth2/v2.0/token' && request.method === 'POST') {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const form = new URLSearchParams(Buffer.concat(chunks).toString())
    return form.get('client_id') === client && form.get('client_secret') === 'synthetic-fixture-secret'
      && form.get('scope') === origin + '/.default' && form.get('grant_type') === 'client_credentials'
      ? send(200, { access_token: 'synthetic-graph-token' }) : send(401, {})
  }
  if (request.headers.authorization !== 'Bearer synthetic-graph-token') return send(401, {})
  if (url.pathname === '/v1.0/organization') return send(200, { value: [{ id: tenant, displayName: company }] })
  if (url.pathname === '/v1.0/users') {
    if (url.searchParams.has('$skiptoken')) return send(200, { value: [people[1]] })
    return send(200, { value: [people[0]], '@odata.nextLink': origin + '/v1.0/users?$skiptoken=page2' })
  }
  return send(404, {})
}).listen(49160, '127.0.0.1')
