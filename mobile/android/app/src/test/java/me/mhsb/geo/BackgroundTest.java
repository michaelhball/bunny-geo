package me.mhsb.geo;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 35, manifest = Config.NONE)
public class BackgroundTest {
    @Test
    public void aFailedTaskIsLoggedAndTheNextTaskStillRuns() throws Exception {
        AtomicReference<Throwable> crash = new AtomicReference<>();
        Thread.UncaughtExceptionHandler previous = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler((thread, e) -> crash.set(e));
        Background worker = new Background("test");
        try {
            CountDownLatch ran = new CountDownLatch(1);
            worker.execute(() -> { throw new IllegalStateException("broken task"); });
            worker.execute(() -> { throw new OutOfMemoryError("broken task"); });
            worker.execute(ran::countDown);
            assertTrue(ran.await(5, TimeUnit.SECONDS));
            assertEquals(null, crash.get());
        } finally {
            worker.shutdownNow();
            Thread.setDefaultUncaughtExceptionHandler(previous);
        }
    }
}
