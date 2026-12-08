package me.mhsb.geo;

import android.content.Context;
import android.graphics.*;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import com.caverock.androidsvg.SVG;
import com.caverock.androidsvg.SVGParseException;
import org.json.*;

final class DeckVisuals {
    static ImageView flag(Context context, String asset, String description) {
        ImageView image = new ImageView(context);
        image.setContentDescription(description);
        image.setScaleType(ImageView.ScaleType.FIT_CENTER);
        if (!asset.matches("/flags/[A-Za-z0-9_.-]+\\.svg")) return image;
        try {
            SVG svg=SVG.getFromAsset(context.getAssets(),asset.substring(1));
            float aspect=svg.getDocumentAspectRatio();
            int width=480,height=Math.max(1,Math.round(width/(aspect>0 ? aspect : 1.5f)));
            Bitmap bitmap=Bitmap.createBitmap(width,height,Bitmap.Config.ARGB_8888);
            svg.renderToCanvas(new Canvas(bitmap),new RectF(0,0,width,height));
            image.setImageBitmap(bitmap);
        } catch(Exception e) { image.setContentDescription("Flag unavailable"); }
        return image;
    }

    /**
     * Draws an outline card's shape as the study engine sends it. A shape with a closer framing
     * opens with it, and a button switches to the full extent and back, as on the website.
     */
    static View outline(StudyActivity app, JSONObject outline) {
        FrameLayout frame = new FrameLayout(app);
        frame.setContentDescription("Country outline");
        if (outline == null) return frame;
        String full = outline.optString("viewBox"), focused = outline.isNull("focusedViewBox") ? "" : outline.optString("focusedViewBox");
        JSONArray paths = outline.optJSONArray("paths");
        // The engine writes only numbers and the path commands M, L and Z.
        if (paths == null || !full.matches("[-0-9. e]+") || !focused.matches("[-0-9. e]*")) return frame;
        String color = String.format("#%06x", AtlasView.GREEN & 0xffffff);
        StringBuilder svgText = new StringBuilder("<svg xmlns='http://www.w3.org/2000/svg' viewBox='" + full + "'>");
        for (int i = 0; i < paths.length(); i++) {
            String d = paths.optString(i);
            if (!d.matches("[-0-9. MLZe]*")) return frame;
            svgText.append("<path fill='").append(color).append("' fill-rule='evenodd' d='").append(d).append("'/>");
        }
        svgText.append("</svg>");
        SVG svg;
        try { svg = SVG.getFromString(svgText.toString()); } catch (SVGParseException e) { return frame; }
        if (!focused.isEmpty()) viewBox(svg, focused);
        View drawing = new View(app) {
            private final RectF area = new RectF();
            @Override protected void onDraw(Canvas c) {
                float w = getWidth(), h = getHeight();
                area.set(w*.05f, h*.05f, w*.95f, h*.95f);
                svg.renderToCanvas(c, area);
            }
        };
        frame.addView(drawing, new FrameLayout.LayoutParams(-1, -1));
        if (focused.isEmpty()) return frame;
        LinearLayout bar = new LinearLayout(app);
        boolean[] showAll = {false};
        Button[] toggle = new Button[1];
        toggle[0] = app.button(bar, "Show full extent", () -> {
            showAll[0] = !showAll[0];
            viewBox(svg, showAll[0] ? full : focused);
            toggle[0].setText(showAll[0] ? "Zoom in" : "Show full extent");
            drawing.invalidate();
        });
        frame.addView(bar, new FrameLayout.LayoutParams(-2, -2, Gravity.BOTTOM | Gravity.END));
        return frame;
    }

    /** Frames the drawing to a viewBox of four numbers: left, top, width and height. */
    private static void viewBox(SVG svg, String box) {
        String[] parts = box.trim().split(" ");
        svg.setDocumentViewBox(Float.parseFloat(parts[0]), Float.parseFloat(parts[1]), Float.parseFloat(parts[2]), Float.parseFloat(parts[3]));
    }
}
