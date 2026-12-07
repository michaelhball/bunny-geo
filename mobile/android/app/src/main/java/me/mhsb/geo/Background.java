package me.mhsb.geo;

import android.util.Log;
import java.util.concurrent.Executor;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * One background thread for the app's work. A task that throws is logged and the app
 * keeps running; the next task runs on the same kind of thread. Every background task
 * goes through one of these, so no failed task can close the app.
 */
final class Background implements Executor {
    private final String name;
    private final ExecutorService thread;

    Background(String name) {
        this.name = name;
        thread = Executors.newSingleThreadExecutor(task -> new Thread(task, "bunnygeo-" + name));
    }

    @Override
    public void execute(Runnable task) {
        thread.execute(() -> {
            try {
                task.run();
            } catch (Throwable e) {
                Log.e("bunnygeo", "A background task on " + name + " failed", e);
            }
        });
    }

    /** Stops the thread and drops the tasks still waiting. */
    void shutdownNow() {
        thread.shutdownNow();
    }
}
