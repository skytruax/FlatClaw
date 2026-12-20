package org.flatclaw.flatcode;

import java.nio.file.Path;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

public final class EngineTest {
    public static void main(String[] args) throws Exception {
        Path binary = Path.of(args[0]);
        Path workspace = Path.of(args[1]);
        assert FlatCodeWindow.enginePath().equals(workspace.getParent().resolve("FlatCode/bin/kilo"));
        String chat;
        try (var engine = new Engine(binary, workspace)) {
            var models = engine.models();
            assert models.stream().noneMatch(model -> model.provider().equals("kilo"));
            var model = models.stream().filter(m -> m.provider().equals("fixture")).findFirst().orElseThrow();
            chat = engine.create();
            for (boolean allow : new boolean[]{false, true}) {
              String session = allow ? chat : engine.create();
              try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
                var turn = pool.submit(() -> { engine.send(session, model, "Inspect sample.py"); return true; });
                Engine.Approval approval = null;
                for (int i = 0; i < 100 && !turn.isDone(); i++) {
                    approval = engine.pending(session);
                    if (approval != null) break;
                    Thread.sleep(150);
                }
                if (turn.isDone()) turn.get();
                if (approval == null || !approval.detail().contains("sample.py")) {
                    engine.stop(session);
                    throw new AssertionError("Missing permission request");
                }
                engine.reply(approval, allow);
                turn.get(20, TimeUnit.SECONDS);
                String transcript = engine.transcript(session);
                assert transcript.contains(allow ? "Sample inspected" : "[ read: error ]") : "Unexpected tool state (allowed=" + allow + ")";
              }
            }
            engine.connect("anthropic", "unused-local-fixture");
        }
        try (var restarted = new Engine(binary, workspace)) {
            assert restarted.models().stream().anyMatch(model -> model.provider().equals("anthropic"));
            assert restarted.history().stream().anyMatch(c -> c.id().equals(chat));
            assert restarted.transcript(chat).contains("Inspect sample.py");
        }
        System.out.println("Provider discovery, prompt, tool permission, denial, answer and session reload passed");
    }
}
