package me.mhsb.geo;

import java.io.FileInputStream;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;
import static org.junit.Assert.*;

@RunWith(RobolectricTestRunner.class)
@Config(sdk=35,manifest=Config.NONE,qualifiers="mdpi")
public class AtlasNamesTest {
    @Test public void tappingTheMapNamesTheCountryUnderTheFinger() throws Exception {
        AtlasView map = new AtlasView(RuntimeEnvironment.getApplication());
        map.layout(0,0,720,360);
        // The build packs this file from public/data/world.json before the tests compile.
        try (FileInputStream world = new FileInputStream("build/generated/atlas/world.bin")) {
            map.setAtlas(AtlasView.load(world));
        }
        assertEquals("Brazil", map.pointAt(-50,-10));
        assertEquals("South Africa", map.pointAt(25,-30));
        assertEquals("Lesotho", map.pointAt(28.3,-29.5));
        assertEquals("Vatican", map.pointAt(12.4533,41.9035));
        assertEquals("Italy", map.pointAt(12.5,42.5));
        assertNull(map.pointAt(-30,0));
        map.release();
    }
}
