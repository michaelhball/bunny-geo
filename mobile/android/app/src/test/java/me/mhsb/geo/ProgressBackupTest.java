package me.mhsb.geo;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 35, manifest = Config.NONE)
public class ProgressBackupTest {
    @Test
    public void theBackupFileIsReplacedWholeAndReadsBackTheSameText() throws Exception {
        Context context = RuntimeEnvironment.getApplication();
        File file = ProgressBackup.file(context);
        ProgressBackup.write(file, "{\"reviews\":[\"first\"]}");
        String progress = "{\"reviews\":[\"Ngāti Tūwharetoa\",\"second\"]}";
        ProgressBackup.write(file, progress);
        assertEquals(progress, ProgressBackup.read(file));
        assertArrayEquals(new String[]{"progress.json.gz"}, file.getParentFile().list());
    }

    @Test
    public void androidBacksUpTheProgressFileAndNothingElse() throws Exception {
        String manifest = read("src/main/AndroidManifest.xml");
        assertTrue(manifest.contains("android:fullBackupContent=\"@xml/backup_rules\""));
        assertTrue(manifest.contains("android:dataExtractionRules=\"@xml/data_extraction_rules\""));
        String rules = read("src/main/res/xml/backup_rules.xml") + read("src/main/res/xml/data_extraction_rules.xml");
        List<String> included = new ArrayList<>();
        Matcher include = Pattern.compile("<include ([^>]*)/>").matcher(rules);
        while (include.find()) included.add(include.group(1).trim());
        assertEquals(3, included.size());
        for (String rule : included) assertEquals("domain=\"file\" path=\"backup/progress.json.gz\"", rule);
        assertEquals("backup/progress.json.gz",
            ProgressBackup.file(RuntimeEnvironment.getApplication()).getPath()
                .substring(RuntimeEnvironment.getApplication().getFilesDir().getPath().length() + 1));
    }

    private static String read(String path) throws Exception {
        return new String(Files.readAllBytes(new File(path).toPath()), StandardCharsets.UTF_8);
    }
}
