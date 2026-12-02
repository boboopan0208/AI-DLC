package cn.iocoder.yudao.module.dlc.service;

import java.time.Duration;
import java.time.Instant;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.Locale;
import java.util.concurrent.ThreadLocalRandom;
import java.util.regex.Pattern;

final class ModelRateLimit {
    private static final Pattern DAILY = Pattern.compile("\\btpd\\b|tokens per day|daily (?:token |usage |request )?(?:quota|limit)");
    private static final Pattern MINUTE = Pattern.compile("\\b[tr]pm\\b|(?:tokens|requests) per minute");
    private static final long WAIT_LIMIT = 65_000;
    private final long started = System.nanoTime();
    private int attempts;
    private long waited;

    static String classify(String code, String type, String message) {
        String signal = (code + " " + type + " " + message).toLowerCase(Locale.ROOT);
        if (signal.contains("exceeded_current_quota_error") || signal.contains("insufficient_quota")
                || signal.contains("insufficient balance") || signal.contains("billing_hard_limit_reached")) return "model-billing-quota";
        if (signal.contains("engine_overloaded_error") || signal.contains("overloaded") || signal.contains("too many requests at the moment")) {
            return "model-overloaded";
        }
        if (DAILY.matcher(signal).find()) return "model-daily-limit";
        if (MINUTE.matcher(signal).find()) return "model-minute-limit";
        if (signal.contains("concurrency") || signal.contains("concurrent request")) return "model-concurrency-limit";
        return "upstream-429";
    }

    static long retryAfter(String value, Instant now) {
        if (value == null) return 0;
        String text = value.strip();
        if (text.matches("[0-9]+")) {
            try { return Math.min(Long.parseLong(text), 66) * 1000; }
            catch (NumberFormatException overflow) { return WAIT_LIMIT + 1; }
        }
        try {
            return Math.max(0, Math.min(WAIT_LIMIT + 1,
                    Duration.between(now, ZonedDateTime.parse(text, DateTimeFormatter.RFC_1123_DATE_TIME).toInstant()).toMillis()));
        } catch (DateTimeParseException invalid) {
            return 0;
        }
    }

    boolean waitForRetry(String failure, long retryAfter, boolean kimi, boolean background, long duration, int timeoutSeconds) {
        if (attempts >= (background ? 2 : 1) || Thread.currentThread().isInterrupted()) return false;
        long delay = switch (failure == null ? "" : failure) {
            case "upstream-429", "model-overloaded", "model-concurrency-limit" -> attempts == 0 ? 3_000 : 9_000;
            case "model-minute-limit" -> 60_000;
            case "upstream-500", "upstream-502", "upstream-503" -> kimi && background && attempts == 0 ? 3_000 : 0;
            default -> 0;
        };
        if (delay == 0) return false;
        // A Retry-After value can identify a shorter remaining interval in the provider's rolling minute.
        if ("model-minute-limit".equals(failure) && retryAfter > 0) delay = 1_000;
        delay = Math.max(delay, retryAfter) + ThreadLocalRandom.current().nextLong(250, 751);
        long elapsed = (System.nanoTime() - started) / 1_000_000;
        if (waited + delay > (background ? WAIT_LIMIT : 8_000) || !background && duration > 8_000
                || background && elapsed + delay + timeoutSeconds * 1000L > 12 * 60_000) return false;
        try {
            Thread.sleep(delay);
            attempts++;
            waited += delay;
            return true;
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            return false;
        }
    }
}
