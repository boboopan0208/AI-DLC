import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.regex.Pattern;

/** Readiness requires the initialized tenant to be available from the running API. */
public final class ApiHealth {
    public static void main(String[] args) throws Exception {
        var url = URI.create("http://127.0.0.1:48080/admin-api/system/tenant/get-id-by-name?name=AI%20DLC");
        try (var client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).build()) {
            var response = client.send(HttpRequest.newBuilder(url).timeout(Duration.ofSeconds(3)).build(),
                    HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() != 200 || !Pattern.compile("\"code\"\\s*:\\s*0\\b").matcher(response.body()).find()
                    || !Pattern.compile("\"data\"\\s*:\\s*[1-9][0-9]*\\b").matcher(response.body()).find()) {
                System.exit(1);
            }
        }
    }
}
