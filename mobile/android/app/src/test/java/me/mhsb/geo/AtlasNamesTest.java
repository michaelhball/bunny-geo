package me.mhsb.geo;

import java.io.FileInputStream;
import java.io.IOException;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;
import static org.junit.Assert.*;

@RunWith(RobolectricTestRunner.class)
@Config(sdk=35,manifest=Config.NONE,qualifiers="mdpi")
public class AtlasNamesTest {
    /** Shows the whole world at 2 pixels per degree, so 16 dp reach 8 degrees. */
    private static AtlasView worldMap() throws IOException {
        AtlasView map = new AtlasView(RuntimeEnvironment.getApplication());
        map.layout(0,0,720,360);
        // The build packs this file from public/data/world.json before the tests compile.
        try (FileInputStream world = new FileInputStream("build/generated/atlas/world.bin")) {
            map.setAtlas(AtlasView.load(world));
        }
        return map;
    }
    @Test public void tappingTheMapNamesTheCountryUnderTheFinger() throws Exception {
        AtlasView map = worldMap();
        assertEquals("Brazil", map.pointAt(-50,-10));
        assertEquals("South Africa", map.pointAt(25,-30));
        assertEquals("Lesotho", map.pointAt(28.3,-29.5));
        assertEquals("Vatican", map.pointAt(12.4533,41.9035));
        assertEquals("Italy", map.pointAt(12.5,42.5));
        map.release();
    }
    @Test public void tappingTheSeaNamesTheNearestPlaceWithinReach() throws Exception {
        AtlasView map = worldMap();
        // About 3 dp west of São Tomé, which is under a pixel wide at this zoom.
        assertEquals("São Tomé and Principe", map.pointAt(5,1));
        assertNull(map.pointAt(-40,30));
        assertEquals("Italy", map.pointAt(12.5,42.5));
        assertEquals("Vatican", map.pointAt(12.4533,41.9035));
        map.release();
    }
    @Test public void tappingTheSameSpotAgainNamesTheNextPlaceInReach() throws Exception {
        AtlasView map = worldMap();
        assertEquals("Malaysia", map.pointAt(103.8,1.55));
        assertEquals("Singapore", map.pointAt(103.8,1.55));
        assertEquals("Indonesia", map.pointAt(103.8,1.55));
        // Zooming the map starts the round again.
        map.zoomAt(2,360,180);
        assertEquals("Malaysia", map.pointAt(103.8,1.55));
        map.release();
    }
}
