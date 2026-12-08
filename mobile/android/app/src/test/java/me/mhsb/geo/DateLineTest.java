package me.mhsb.geo;

import java.io.FileInputStream;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;
import static org.junit.Assert.*;

@RunWith(RobolectricTestRunner.class)
@Config(sdk=35,manifest=Config.NONE)
public class DateLineTest {
    /** Fiji's two pieces, cut along 180° and Natural Earth's -179.9751°. */
    private static final String FIJI = "[[[[178,-17],[180,-17],[180,-16],[178,-16],[178,-17]]],"
        + "[[[-179.9751,-17],[-179,-17],[-179,-16],[-179.9751,-16],[-179.9751,-17]]]]";

    @Test public void cutEdgesRunAlongTheRingsFarthestLongitudeNext180() {
        float[] east = {178,17, 180,17, 180,16, 178,16, 178,17};
        assertArrayEquals(new boolean[]{false,false,true,false,false}, DateLine.cuts(east));
        float[] inland = {170,17, 172,17, 172,16, 170,16, 170,17};
        assertArrayEquals(new boolean[5], DateLine.cuts(inland));
    }

    @Test public void aPlaceCutOnBothSidesLeavesTheCutsOutOfItsOutline() throws Exception {
        for (AtlasView.Shape piece : AtlasView.areas(new JSONArray(FIJI))) assertNotNull(piece.outline);
    }

    @Test public void aPlaceCutOnOneSideKeepsItsBorderAt180() throws Exception {
        String asia = "[[[[170,60],[180,60],[180,70],[170,70],[170,60]]]]";
        assertNull(AtlasView.areas(new JSONArray(asia)).get(0).outline);
    }

    @Test public void theBaseMapLeavesCutsOutOfCountriesThatCross180() throws Exception {
        List<AtlasView.Shape> shapes;
        // The build packs this file from public/data/world.json before the tests compile.
        try (FileInputStream world = new FileInputStream("build/generated/atlas/world.bin")) {
            shapes = AtlasView.load(world);
        }
        List<String> cut = new ArrayList<>();
        for (AtlasView.Shape shape : shapes)
            if (shape.outline != null && shape.name != null && !cut.contains(shape.name)) cut.add(shape.name);
        cut.sort(null);
        assertEquals(List.of("Antarctica", "Fiji", "Russian Federation"), cut);
    }
}
