package org.flatclaw.flatcode;

import com.google.gson.Gson;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;

/** One authenticated loopback engine per open project. Never forward its output to the IDE log. */
final class Engine implements AutoCloseable {
    private static final Gson JSON = new Gson();
    private static final Pattern READY = Pattern.compile(".*server listening on (http://127\\.0\\.0\\.1:[0-9]+)/?\\s*");
    private final HttpClient client = HttpClient.newBuilder().proxy(HttpClient.Builder.NO_PROXY)
            .connectTimeout(Duration.ofSeconds(5)).version(HttpClient.Version.HTTP_1_1).build();
    private final CompletableFuture<String> address = new CompletableFuture<>();
    private final Process process;
    private final String auth;
    private final Path directory;

    Engine(Path binary, Path project) throws IOException {
        directory = project.toRealPath();
        if (!Files.isExecutable(binary) && !binary.toFile().setExecutable(true, true)) {
            throw new IOException("Cannot run the bundled engine");
        }
        var builder = new ProcessBuilder(binary.toString(), "serve", "--hostname", "127.0.0.1", "--port", "0")
                .directory(directory.toFile()).redirectError(ProcessBuilder.Redirect.DISCARD);
        var env = builder.environment();
        String password = UUID.randomUUID().toString();
        auth = "Basic " + Base64.getEncoder().encodeToString(("flatcode:" + password).getBytes(StandardCharsets.UTF_8));
        env.put("KILO_SERVER_PASSWORD", password);
        env.put("KILO_SERVER_USERNAME", "flatcode");
        env.put("KILO_DB", "pycharm.db");
        env.put("KILO_TELEMETRY_LEVEL", "off");
        for (String option : List.of("SHARE", "SESSION_INGEST", "PRESENCE", "AUTOUPDATE", "MODELS_FETCH")) {
            env.put("KILO_DISABLE_" + option, "1");
        }
        for (String service : List.of("MARKETPLACE_BASE", "API", "AI_GATEWAY", "AUTO_ROUTING", "SESSION_INGEST")) {
            env.put("KILO_" + service + "_URL", "http://127.0.0.1:9");
        }
        env.put("KILO_CONFIG_CONTENT", JSON.toJson(Map.of("disabled_providers", List.of("kilo"),
                "share", "disabled", "autoupdate", false)));
        process = builder.start();
        Thread.startVirtualThread(() -> {
            try (var reader = process.inputReader(StandardCharsets.UTF_8)) {
                for (String line; (line = reader.readLine()) != null;) {
                    var match = READY.matcher(line);
                    if (match.matches()) address.complete(match.group(1));
                }
                address.completeExceptionally(new IOException("Engine exited before startup"));
            } catch (IOException e) {
                address.completeExceptionally(e);
                process.destroy();
            }
        });
    }

    private JsonElement request(String method, String path, Object body) throws Exception {
        String base = address.get(30, TimeUnit.SECONDS);
        if (!process.isAlive()) throw new IOException("Engine stopped");
        var payload = body == null ? HttpRequest.BodyPublishers.noBody() : HttpRequest.BodyPublishers.ofString(JSON.toJson(body));
        var call = HttpRequest.newBuilder(URI.create(base + path)).header("Authorization", auth)
                .header("Content-Type", "application/json").method(method, payload)
                .timeout(Duration.ofSeconds(path.endsWith("/message") ? 1800 : path.endsWith("/callback") ? 300 : 45)).build();
        var response = client.send(call, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        if (response.statusCode() / 100 != 2) throw new IOException("Engine request failed: " + response.statusCode());
        return JsonParser.parseString(response.body());
    }

    record Model(String provider, String id, String label) {
        @Override public String toString() { return label; }
    }

    List<Model> models() throws Exception {
        var data = request("GET", "/provider", null).getAsJsonObject();
        var connected = data.getAsJsonArray("connected");
        List<Model> result = new ArrayList<>();
        for (var entry : data.getAsJsonArray("all")) {
            var provider = entry.getAsJsonObject();
            var id = provider.get("id");
            if (!connected.contains(id) || id.getAsString().equals("kilo")) continue;
            for (var model : provider.getAsJsonObject("models").entrySet()) {
                String name = model.getValue().getAsJsonObject().get("name").getAsString();
                result.add(new Model(id.getAsString(), model.getKey(), provider.get("name").getAsString() + " / " + name));
            }
        }
        result.sort(Comparator.comparing(Model::label));
        return result;
    }

    void connect(String provider, String key) throws Exception {
        if (!List.of("openai", "anthropic", "google", "openrouter").contains(provider)) throw new IllegalArgumentException();
        request("PUT", "/auth/" + provider, Map.of("type", "api", "key", key));
    }

    void signIn(java.util.function.Consumer<URI> open) throws Exception {
        var methods = request("GET", "/provider/auth", null).getAsJsonObject().getAsJsonArray("openai");
        for (int i = 0; i < methods.size(); i++) {
            var method = methods.get(i).getAsJsonObject();
            if (!method.get("type").getAsString().equals("oauth") || !method.get("label").getAsString().contains("browser")) continue;
            var choice = Map.of("method", i);
            var flow = request("POST", "/provider/openai/oauth/authorize", choice).getAsJsonObject();
            URI url = URI.create(flow.get("url").getAsString());
            if (!"https".equals(url.getScheme()) || !"auth.openai.com".equals(url.getRawAuthority()) ||
                    !flow.get("method").getAsString().equals("auto")) throw new IOException("Unexpected sign-in method");
            open.accept(url);
            request("POST", "/provider/openai/oauth/callback", choice);
            return;
        }
        throw new IOException("No browser sign-in available");
    }

    record Chat(String id, String title) {
        @Override public String toString() { return title; }
    }

    List<Chat> history() throws Exception {
        List<Chat> chats = new ArrayList<>();
        for (var item : request("GET", "/session?roots=true&limit=100", null).getAsJsonArray()) {
            var chat = item.getAsJsonObject();
            if (!directory.toString().equals(chat.get("directory").getAsString())) continue;
            chats.add(new Chat(chat.get("id").getAsString(), chat.get("title").getAsString()));
        }
        return chats;
    }

    private static Map<String, String> rule(String name, String action) {
        return Map.of("permission", name, "pattern", "*", "action", action);
    }

    String create() throws Exception {
        var rules = List.of(rule("*", "ask"), rule("task", "deny"), rule("question", "deny"), rule("agent_manager", "deny"));
        return request("POST", "/session", Map.of("permission", rules)).getAsJsonObject().get("id").getAsString();
    }

    void send(String session, Model model, String prompt) throws Exception {
        var input = Map.of("agent", "code", "model", Map.of("providerID", model.provider(), "modelID", model.id()),
                "parts", List.of(Map.of("type", "text", "text", prompt)));
        var result = request("POST", "/session/" + session + "/message", input).getAsJsonObject();
        if (result.getAsJsonObject("info").has("error")) throw new IOException("Turn failed");
    }

    void stop(String session) throws Exception {
        request("POST", "/session/" + session + "/abort", null);
    }

    record Approval(String id, String detail) {}

    Approval pending(String session) throws Exception {
        for (var item : request("GET", "/permission", null).getAsJsonArray()) {
            var ask = item.getAsJsonObject();
            if (!session.equals(ask.get("sessionID").getAsString())) continue;
            var description = new StringBuilder(ask.get("permission").getAsString());
            for (var pattern : ask.getAsJsonArray("patterns")) description.append("\n").append(pattern.getAsString());
            var details = ask.getAsJsonObject("metadata");
            for (String field : List.of("command", "filepath", "diff")) {
                if (details.has(field) && details.get(field).isJsonPrimitive()) description.append("\n\n").append(details.get(field).getAsString());
            }
            return new Approval(ask.get("id").getAsString(), description.toString());
        }
        return null;
    }

    void reply(Approval approval, boolean allow) throws Exception {
        if (!request("POST", "/permission/" + approval.id() + "/reply",
                Map.of("reply", allow ? "once" : "reject", "interactive", true)).getAsBoolean()) {
            throw new IOException("Permission response refused");
        }
    }

    String transcript(String session) throws Exception {
        StringBuilder text = new StringBuilder();
        for (var item : request("GET", "/session/" + session + "/message?limit=60", null).getAsJsonArray()) {
            var message = item.getAsJsonObject();
            boolean user = message.getAsJsonObject("info").get("role").getAsString().equals("user");
            for (var value : message.getAsJsonArray("parts")) {
                JsonObject part = value.getAsJsonObject();
                if (part.has("synthetic") && part.get("synthetic").getAsBoolean()) continue;
                switch (part.get("type").getAsString()) {
                    case "text" -> text.append(user ? "You\n" : "FlatCode\n").append(part.get("text").getAsString()).append("\n\n");
                    case "tool" -> text.append("[ ").append(part.get("tool").getAsString()).append(": ")
                            .append(part.getAsJsonObject("state").get("status").getAsString()).append(" ]\n\n");
                }
            }
        }
        return text.toString();
    }

    boolean isRunning() { return process.isAlive(); }

    @Override public void close() {
        process.destroy();
        client.shutdownNow();
    }
}
