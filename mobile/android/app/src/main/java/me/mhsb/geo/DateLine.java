package me.mhsb.geo;

import android.graphics.Path;
import java.util.List;

/**
 * A place that crosses the 180° meridian is stored as pieces cut along a meridian next to 180°. Natural Earth
 * places some cuts slightly short of it, such as 179.99989° or -179.9751°. The map fills each piece and leaves
 * the cut edges out of the outline, as the website does.
 */
final class DateLine {
    private DateLine() {}

    /**
     * Marks the cut edges of a ring of x, y pairs, x being longitude. Edge i joins point i - 1 to point i. A cut
     * edge runs along one longitude within 0.1° of 180°, and that longitude is the ring's farthest on its side.
     */
    static boolean[] cuts(float[] ring) {
        int points = ring.length / 2;
        boolean[] cuts = new boolean[points];
        float east = Float.NEGATIVE_INFINITY, west = Float.POSITIVE_INFINITY;
        for (int i = 0; i < points; i++) {
            east = Math.max(east, ring[2 * i]);
            west = Math.min(west, ring[2 * i]);
        }
        for (int i = 1; i < points; i++) {
            float lon = ring[2 * i];
            cuts[i] = lon == ring[2 * i - 2] && 180 - Math.abs(lon) < 0.1f && lon == (lon > 0 ? east : west);
        }
        return cuts;
    }

    /**
     * Gives the pieces of one place outlines without their cut edges, when the place has cut pieces on both
     * sides of 180°. A place cut on one side only, such as Asia, keeps the edge, because it is the place's border.
     */
    static void hideCuts(List<AtlasView.Shape> pieces) {
        boolean east = false, west = false;
        for (AtlasView.Shape piece : pieces) {
            if (piece.rings == null || piece.rings.length == 0) continue;
            float[] outer = piece.rings[0];
            boolean[] cuts = cuts(outer);
            for (int i = 1; i < cuts.length; i++) {
                if (!cuts[i]) continue;
                if (outer[2 * i] > 0) east = true;
                else west = true;
            }
        }
        if (!east || !west) return;
        for (AtlasView.Shape piece : pieces) {
            if (piece.rings == null) continue;
            Path outline = new Path();
            for (float[] ring : piece.rings) {
                boolean[] cuts = cuts(ring);
                for (int i = 0; i < cuts.length; i++) {
                    if (i == 0 || cuts[i]) outline.moveTo(ring[2 * i], ring[2 * i + 1]);
                    else outline.lineTo(ring[2 * i], ring[2 * i + 1]);
                }
            }
            piece.outline = outline;
        }
    }
}
