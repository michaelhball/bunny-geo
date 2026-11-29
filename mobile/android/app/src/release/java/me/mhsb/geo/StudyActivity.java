package me.mhsb.geo;

import android.net.Uri;
import com.google.androidbrowserhelper.trusted.LauncherActivity;

public final class StudyActivity extends LauncherActivity {
    @Override
    protected Uri getLaunchingUrl() {
        return Uri.parse("https://geo.mhsb.me/");
    }
}
