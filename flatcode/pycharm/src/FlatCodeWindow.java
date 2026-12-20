package org.flatclaw.flatcode;

import com.intellij.ide.BrowserUtil;
import com.intellij.ide.trustedProjects.TrustedProjects;
import com.intellij.openapi.application.PathManager;
import com.intellij.openapi.Disposable;
import com.intellij.openapi.fileEditor.FileDocumentManager;
import com.intellij.openapi.fileEditor.FileEditorManager;
import com.intellij.openapi.project.DumbAware;
import com.intellij.openapi.project.Project;
import com.intellij.openapi.vfs.VirtualFileManager;
import com.intellij.openapi.wm.ToolWindow;
import com.intellij.openapi.wm.ToolWindowFactory;
import com.intellij.ui.components.JBLabel;
import com.intellij.ui.components.JBScrollPane;
import com.intellij.ui.components.JBTextArea;
import com.intellij.util.ui.JBUI;
import java.awt.BorderLayout;
import java.awt.GridLayout;
import java.awt.event.KeyEvent;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.concurrent.Callable;
import java.util.function.Consumer;
import javax.swing.*;

public final class FlatCodeWindow implements ToolWindowFactory, DumbAware {
    static Path enginePath() {
        Path jar = PathManager.getJarForClass(FlatCodeWindow.class);
        if (jar == null || !jar.endsWith("lib/flatcode.jar")) {
            throw new IllegalStateException("Cannot locate the installed FlatCode plugin");
        }
        return jar.getParent().resolveSibling("bin").resolve("kilo");
    }

    @Override public void createToolWindowContent(Project project, ToolWindow window) {
        var panel = new Panel(project);
        var manager = window.getContentManager();
        var content = manager.getFactory().createContent(panel, "", false);
        content.setDisposer(panel);
        manager.addContent(content);
        panel.start();
    }

    private static final class Panel extends JPanel implements Disposable {
        private final Project project;
        private final JButton connect = new JButton("Connect");
        private final JButton history = new JButton("History");
        private final JButton fresh = new JButton("New chat");
        private final JButton selection = new JButton("Add selection");
        private final JButton submit = new JButton("Send");
        private final JComboBox<Engine.Model> models = new JComboBox<>();
        private final JBTextArea conversation = area(12);
        private final JBTextArea input = area(4);
        private final JBLabel status = new JBLabel();
        private final Timer poll = new Timer(900, e -> updateTurn());
        private volatile Engine engine;
        private volatile boolean disposed;
        private String session;
        private int generation;
        private boolean sending;

        Panel(Project project) {
            super(new BorderLayout(0, JBUI.scale(8)));
            this.project = project;
            setBorder(JBUI.Borders.empty(8));
            var top = new JPanel(new BorderLayout(0, JBUI.scale(6)));
            var actions = new JPanel(new GridLayout(1, 3, JBUI.scale(4), 0));
            for (var button : new JButton[]{fresh, history, connect}) actions.add(button);
            top.add(actions, BorderLayout.NORTH);
            models.setPrototypeDisplayValue(new Engine.Model("", "", "Provider / model"));
            models.getAccessibleContext().setAccessibleName("Provider and model");
            models.addActionListener(e -> {
                if (models.isEnabled() && !sending) controls(true, "Ready");
            });
            top.add(models, BorderLayout.CENTER);
            add(top, BorderLayout.NORTH);
            conversation.setEditable(false);
            conversation.getAccessibleContext().setAccessibleName("Conversation");
            add(new JBScrollPane(conversation), BorderLayout.CENTER);
            var bottom = new JPanel(new BorderLayout(0, JBUI.scale(6)));
            bottom.add(status, BorderLayout.NORTH);
            input.getEmptyText().setText("Ask about this project");
            bottom.add(new JBScrollPane(input), BorderLayout.CENTER);
            var row = new JPanel(new BorderLayout());
            row.add(selection, BorderLayout.WEST);
            row.add(submit, BorderLayout.EAST);
            bottom.add(row, BorderLayout.SOUTH);
            add(bottom, BorderLayout.SOUTH);
            poll.setRepeats(false);
            connect.addActionListener(e -> { if (engine == null) start(); else connect(); });
            fresh.addActionListener(e -> { session = null; showText(""); input.requestFocusInWindow(); });
            history.addActionListener(e -> history());
            selection.addActionListener(e -> attach());
            submit.addActionListener(e -> { if (sending) stop(); else send(); });
            input.registerKeyboardAction(e -> { if (!sending && submit.isEnabled()) send(); },
                    KeyStroke.getKeyStroke(KeyEvent.VK_ENTER, java.awt.Toolkit.getDefaultToolkit().getMenuShortcutKeyMaskEx()), WHEN_FOCUSED);
        }

        private static JBTextArea area(int rows) {
            var text = new JBTextArea(rows, 24);
            text.setLineWrap(true);
            text.setWrapStyleWord(true);
            text.setBorder(JBUI.Borders.empty(6));
            return text;
        }

        private void controls(boolean ready, String message) {
            status.setText(message);
            connect.setEnabled(ready);
            connect.setText(engine == null ? "Retry" : "Connect");
            boolean active = ready && engine != null;
            fresh.setEnabled(active);
            history.setEnabled(active);
            models.setEnabled(active && models.getItemCount() > 0);
            submit.setText(sending ? "Stop" : "Send");
            submit.setEnabled(sending || (models.isEnabled() && models.getSelectedItem() != null));
            selection.setEnabled(active);
            input.setEnabled(active);
        }

        private void showText(String value) {
            if (conversation.getText().equals(value)) return;
            conversation.setText(value);
            conversation.setCaretPosition(value.length());
        }

        // All state changes run on the EDT. Ignore late progress and permission replies after a turn ends.
        private <T> void run(Callable<T> work, Consumer<T> done, String failure) {
            int ticket = generation;
            Thread.startVirtualThread(() -> {
                try {
                    T result = work.call();
                    SwingUtilities.invokeLater(() -> { if (!disposed && generation == ticket) done.accept(result); });
                } catch (Exception ex) {
                    SwingUtilities.invokeLater(() -> {
                        if (disposed || generation != ticket) return;
                        if (sending || !engineReady() || !engine.isRunning()) disconnect();
                        controls(true, failure + " (" + ex.getClass().getSimpleName() + ")");
                    });
                }
            });
        }

        private boolean engineReady() { return engine != null && models.getItemCount() > 0; }

        private void start() {
            if (project.getBasePath() == null || !TrustedProjects.isProjectTrusted(project)) {
                controls(true, "Open a trusted local project to use FlatCode.");
                return;
            }
            var root = Path.of(project.getBasePath());
            controls(false, "Starting FlatCode...");
            run(() -> {
                var local = new Engine(enginePath(), root);
                engine = local;
                if (disposed) local.close();
                return local.models();
            }, list -> {
                models.setModel(new DefaultComboBoxModel<>(list.toArray(Engine.Model[]::new)));
                models.setSelectedIndex(-1);
                if (list.isEmpty()) showText("Connect a provider to start.\n\nChoose ChatGPT browser sign-in or use your own API key. Questions and relevant code go to the provider you choose. FlatCode keeps project chats on this computer.");
                else if (session == null) showText("");
                controls(true, list.isEmpty() ? "No provider connected" : "Choose a provider and model above");
            }, "Cannot start FlatCode. Check the Mac build and retry.");
        }

        private void connect() {
            String[] choices = {"ChatGPT (browser)", "OpenAI", "Anthropic", "Google", "OpenRouter"};
            var selected = JOptionPane.showInputDialog(this, "Connect a provider", "FlatCode",
                    JOptionPane.PLAIN_MESSAGE, null, choices, choices[0]);
            if (selected == null) return;
            var local = engine;
            if (choices[0].equals(selected)) {
                controls(false, "Finish signing in in your browser...");
                run(() -> { local.signIn(url -> BrowserUtil.browse(url)); return true; },
                        ok -> restart(), "Browser sign-in failed. Retry.");
                return;
            }
            var key = new JPasswordField(30);
            int result = JOptionPane.showConfirmDialog(this, new Object[]{selected + " API key", key,
                    "Saved locally with your FlatCode provider settings."}, "Connect provider", JOptionPane.OK_CANCEL_OPTION);
            if (result != JOptionPane.OK_OPTION) return;
            char[] secret = key.getPassword();
            key.setText("");
            if (secret.length == 0) return;
            controls(false, "Connecting...");
            run(() -> {
                try { local.connect(selected.toString().toLowerCase(java.util.Locale.ROOT), new String(secret).strip()); }
                finally { Arrays.fill(secret, '\0'); }
                return true;
            }, ok -> restart(), "Could not connect. Check your provider.");
        }

        private void restart() {
            disconnect();
            start();
        }

        private void history() {
            controls(false, "Loading project chats...");
            run(engine::history, chats -> {
                controls(true, chats.isEmpty() ? "No saved chats for this project" : "Ready");
                if (chats.isEmpty()) return;
                var choice = (Engine.Chat) JOptionPane.showInputDialog(this, "Continue a project chat", "FlatCode",
                        JOptionPane.PLAIN_MESSAGE, null, chats.toArray(), chats.getFirst());
                if (choice == null) return;
                controls(false, "Loading chat...");
                run(() -> engine.transcript(choice.id()), text -> {
                    session = choice.id();
                    showText(text);
                    controls(true, "Ready");
                }, "Could not open chat.");
            }, "Could not load history.");
        }

        private void attach() {
            var editor = FileEditorManager.getInstance(project).getSelectedTextEditor();
            if (editor == null || !editor.getSelectionModel().hasSelection()) {
                status.setText("Select code in the editor first.");
                return;
            }
            var file = FileDocumentManager.getInstance().getFile(editor.getDocument());
            input.append("\n" + (file == null ? "Selected code" : file.getName()) + ":\n" + editor.getSelectionModel().getSelectedText() + "\n");
            input.requestFocusInWindow();
        }

        private void send() {
            String prompt = input.getText().strip();
            var model = (Engine.Model) models.getSelectedItem();
            if (prompt.isEmpty() || model == null || sending) return;
            if (session == null) {
                controls(false, "Starting chat...");
                run(engine::create, id -> { session = id; send(); }, "Could not start chat.");
                return;
            }
            sending = true;
            controls(false, "Working...");
            input.setText("");
            conversation.append("You\n" + prompt + "\n\n");
            var local = engine;
            String id = session;
            poll.start();
            run(() -> {
                local.send(id, model, prompt);
                return local.transcript(id);
            }, text -> finish(text, "Ready"), "Turn failed. Check your provider and retry.");
        }

        private void updateTurn() {
            if (!sending) return;
            var local = engine;
            String id = session;
            run(() -> local.pending(id), approval -> {
                if (approval == null) {
                    run(() -> local.transcript(id), text -> { showText(text); poll.restart(); }, "Cannot read chat.");
                    return;
                }
                var detail = area(14);
                detail.setColumns(60);
                detail.setText(approval.detail());
                detail.setCaretPosition(0);
                detail.setEditable(false);
                int ticket = generation;
                int choice = JOptionPane.showOptionDialog(this, new JBScrollPane(detail), "FlatCode requests permission",
                        JOptionPane.DEFAULT_OPTION, JOptionPane.WARNING_MESSAGE, null, new String[]{"Deny", "Allow once"}, "Deny");
                if (disposed || ticket != generation) return;
                run(() -> { local.reply(approval, choice == 1); return true; }, ok -> poll.restart(), "Permission request failed.");
            }, "Cannot read permission requests.");
        }

        private void stop() {
            generation++;
            poll.stop();
            status.setText("Stopping...");
            submit.setEnabled(false);
            var local = engine;
            String id = session;
            run(() -> { local.stop(id); return local.transcript(id); }, text -> finish(text, "Stopped"), "Engine stopped.");
        }

        private void finish(String text, String message) {
            generation++;
            poll.stop();
            sending = false;
            showText(text);
            controls(true, message);
            VirtualFileManager.getInstance().asyncRefresh(null);
            input.requestFocusInWindow();
        }

        private void disconnect() {
            generation++;
            poll.stop();
            sending = false;
            var local = engine;
            engine = null;
            if (local != null) Thread.startVirtualThread(local::close);
        }

        @Override public void dispose() {
            disposed = true;
            disconnect();
        }
    }
}
