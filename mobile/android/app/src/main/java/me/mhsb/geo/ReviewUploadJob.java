package me.mhsb.geo;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.os.Handler;
import android.os.Looper;

/**
 * Sends the signed-in account the ratings and changes saved on this phone, once the phone has a
 * network. The app schedules it after a rating or a change, so it runs only while one waits.
 */
public final class ReviewUploadJob extends JobService {
    static final Background worker = new Background("uploads");
    private static final int ID = 12864;
    private static final Object lock = new Object();
    private static long generation;
    private JobParameters current;

    static void schedule(Context context) {
        JobScheduler scheduler = context.getSystemService(JobScheduler.class);
        synchronized (lock) {
            generation++;
            if (scheduler.getPendingJob(ID) != null) return;
            scheduler.schedule(new JobInfo.Builder(ID,new ComponentName(context,ReviewUploadJob.class))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setMinimumLatency(30_000)
                .setBackoffCriteria(30_000,JobInfo.BACKOFF_POLICY_EXPONENTIAL).setPersisted(true).build());
        }
    }

    @Override public boolean onStartJob(JobParameters params) {
        current = params;
        long before;
        synchronized (lock) { before = generation; }
        worker.execute(() -> {
            boolean retry = false;
            try (PhoneStore store = new PhoneStore(getApplicationContext())) {
                if (PhoneStore.hosted()) store.signIn = StudySignIn.restore(store.credentials);
                if (store.account() != null) {
                    store.openAccount();
                    store.uploads.sync(false);
                }
            } catch (Throwable e) { retry = true; }
            boolean failed = retry;
            new Handler(Looper.getMainLooper()).post(() -> {
                if (current != params) return;
                synchronized (lock) {
                    current = null;
                    jobFinished(params,failed || generation != before);
                }
            });
        });
        return true;
    }

    @Override public boolean onStopJob(JobParameters params) {
        current = null;
        return true;
    }
}
