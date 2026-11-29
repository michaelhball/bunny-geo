package me.mhsb.geo;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RectF;
import android.view.GestureDetector;
import android.view.MotionEvent;
import android.view.ScaleGestureDetector;
import android.view.View;
import java.io.BufferedInputStream;
import java.io.DataInputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** World coordinates are longitude east and latitude south. Copies repeat across the Pacific. */
final class AtlasView extends View {
    interface Tap {
        void select(double longitude, double latitude);
    }
    static final int GREEN = 0xff397451, RED = 0xffb7453f, OCEAN = 0xffe5eff0;
    private static final int EDGE = 0xff82938a, LAND = 0xfffaf9f2;
    static final class Shape {
        final Path path = new Path();
        final RectF bounds = new RectF();
        final int style;
        final float minimumScale;
        Shape(int style, int minZoom) {
            this.style = style;
            this.minimumScale = (float) Math.pow(2, minZoom - 1);
            path.setFillType(Path.FillType.EVEN_ODD);
        }
        void finish() {
            path.computeBounds(bounds, true);
        }
    }
    static List<Shape> load(Context context) throws IOException {
        List<Shape> shapes = new ArrayList<>();
        try (DataInputStream in =
                 new DataInputStream(new BufferedInputStream(context.getAssets().open("world.bin")))) {
            for (int type; (type = in.readUnsignedByte()) != 255;) {
                Shape shape = new Shape(type, in.readUnsignedByte());
                int rings = in.readInt();
                for (int r = 0; r < rings; r++) {
                    int count = in.readInt();
                    for (int i = 0; i < count; i++) {
                        float x = in.readFloat(), y = in.readFloat();
                        if (i == 0)
                            shape.path.moveTo(x, y);
                        else
                            shape.path.lineTo(x, y);
                    }
                    if (type != 2 && type != 3)
                        shape.path.close();
                }
                shape.finish();
                shapes.add(shape);
            }
        }
        return shapes;
    }

    private List<Shape> atlas = new ArrayList<>();
    private final List<Shape> target = new ArrayList<>();
    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final float dp;
    private float lon = 0, south = -10, zoom = 1;
    private int tone = GREEN;
    private JSONArray center, pins = new JSONArray();
    private final RectF visible = new RectF();
    Tap onTap;
    private final GestureDetector drag;
    private final ScaleGestureDetector pinch;
    private boolean multiple;
    AtlasView(Context context) {
        super(context);
        dp = getResources().getDisplayMetrics().density;
        setContentDescription("World map");
        setClickable(true);
        drag = new GestureDetector(context, new GestureDetector.SimpleOnGestureListener() {
            @Override
            public boolean onDown(MotionEvent e) {
                return true;
            }
            @Override
            public boolean onScroll(MotionEvent start, MotionEvent end, float dx, float dy) {
                if (!pinch.isInProgress()) {
                    lon = wrap(lon + dx / scale());
                    south = limit(south + dy / scale(), -85, 85);
                    invalidate();
                }
                return true;
            }
            @Override
            public boolean onSingleTapConfirmed(MotionEvent e) {
                if (!multiple && onTap != null) {
                    double latitude = -(south + (e.getY() - getHeight() / 2f) / scale());
                    if (Math.abs(latitude) <= 90) {
                        performClick();
                        onTap.select(wrap(lon + (e.getX() - getWidth() / 2f) / scale()), latitude);
                    }
                }
                return true;
            }
            @Override
            public boolean onDoubleTap(MotionEvent e) {
                zoomAt(2, e.getX(), e.getY());
                return true;
            }
        });
        pinch =
            new ScaleGestureDetector(context, new ScaleGestureDetector.SimpleOnScaleGestureListener() {
                @Override
                public boolean onScale(ScaleGestureDetector detector) {
                    zoomAt(detector.getScaleFactor(), detector.getFocusX(), detector.getFocusY());
                    return true;
                }
            });
        pinch.setQuickScaleEnabled(false);
    }
    @Override
    public boolean performClick() {
        super.performClick();
        return true;
    }
    @Override
    public boolean onTouchEvent(MotionEvent event) {
        if (event.getActionMasked() == MotionEvent.ACTION_DOWN)
            multiple = false;
        if (event.getPointerCount() > 1)
            multiple = true;
        pinch.onTouchEvent(event);
        drag.onTouchEvent(event);
        return true;
    }
    private static float limit(float n, float low, float high) {
        return Math.min(high, Math.max(low, n));
    }
    private static float wrap(float x) {
        return (x + 180) % 360 < 0 ? (x + 180) % 360 + 180 : (x + 180) % 360 - 180;
    }
    private float scale() {
        return Math.max(.01f, Math.min(getWidth() / 360f, getHeight() / 180f)) * zoom;
    }
    void zoomAt(float factor, float x, float y) {
        float before = scale();
        zoom = limit(zoom * factor, 1, 2048);
        lon = wrap(lon + (x - getWidth() / 2f) * (1 / before - 1 / scale()));
        south = limit(south + (y - getHeight() / 2f) * (1 / before - 1 / scale()), -90, 90);
        invalidate();
    }
    void setAtlas(List<Shape> shapes) {
        atlas = shapes;
        invalidate();
    }
    void setPins(JSONArray values) {
        pins = values;
        invalidate();
    }
    void frame(JSONArray point, JSONArray bounds) {
        lon = 0;
        south = -10;
        zoom = 1;
        if (bounds != null && bounds.length() == 4) {
            float span = (float) (bounds.optDouble(2) - bounds.optDouble(0));
            lon = wrap((float) bounds.optDouble(0) + span / 2);
            south = -(float) (bounds.optDouble(1) + bounds.optDouble(3)) / 2;
            zoom = limit(Math.min(285 / Math.max(1, span),
                             140 / Math.max(1, (float) (bounds.optDouble(3) - bounds.optDouble(1)))),
                1, 32);
        } else if (point != null) {
            lon = (float) point.optDouble(0);
            south = -(float) point.optDouble(1);
            zoom = 2.6f;
        }
        invalidate();
    }
    void fitPlace(JSONArray point) {
        frame(point, null);
        if (point == null || getWidth() <= 0 || getHeight() <= 0)
            return;
        float dx = 0, dy = 0;
        for (Shape shape : target) {
            RectF b = shape.bounds;
            dx = Math.max(dx, Math.max(Math.abs(wrap(b.left - lon)), Math.abs(wrap(b.right - lon))));
            dy = Math.max(dy, Math.max(Math.abs(b.top - south), Math.abs(b.bottom - south)));
        }
        float base = Math.min(getWidth() / 360f, getHeight() / 180f);
        zoom = limit(Math.min(getWidth() / (base * 2.5f * Math.max(dx, 1)),
                         getHeight() / (base * 2.5f * Math.max(dy, 1))),
            1, 64);
        invalidate();
    }
    void highlight(JSONObject geometry, JSONArray point, int color) throws JSONException {
        target.clear();
        center = point;
        tone = color;
        if (geometry != null) {
            JSONArray coords = geometry.getJSONArray("coordinates");
            switch (geometry.getString("type")) {
                case "Point":
                    center = coords;
                    break;
                case "Polygon":
                    addPolygon(coords);
                    break;
                case "MultiPolygon":
                    for (int i = 0; i < coords.length(); i++) addPolygon(coords.getJSONArray(i));
                    break;
                case "MultiLineString":
                    for (int i = 0; i < coords.length(); i++) {
                        Shape line = new Shape(2, 0);
                        ring(line, coords.getJSONArray(i), false);
                        line.finish();
                        target.add(line);
                    }
                    break;
                default:
                    break;
            }
        }
        invalidate();
    }
    private void addPolygon(JSONArray rings) throws JSONException {
        Shape area = new Shape(0, 0);
        for (int i = 0; i < rings.length(); i++) ring(area, rings.getJSONArray(i), true);
        area.finish();
        target.add(area);
    }
    private static void ring(Shape shape, JSONArray coords, boolean closed) throws JSONException {
        for (int i = 0; i < coords.length(); i++) {
            JSONArray pt = coords.getJSONArray(i);
            float x = (float) pt.getDouble(0), y = -(float) pt.getDouble(1);
            if (i == 0)
                shape.path.moveTo(x, y);
            else
                shape.path.lineTo(x, y);
        }
        if (closed)
            shape.path.close();
    }
    private void path(Canvas c, Shape item, int color, boolean fill, float width) {
        paint.setColor(color);
        paint.setStyle(fill ? Paint.Style.FILL : Paint.Style.STROKE);
        paint.setStrokeWidth(width * dp / scale());
        c.drawPath(item.path, paint);
    }
    private void dot(Canvas c, JSONArray pt, int color, float radius) {
        if (pt == null)
            return;
        float x = (float) pt.optDouble(0), y = -(float) pt.optDouble(1);
        paint.setStyle(Paint.Style.FILL);
        paint.setColor(0xffffffff);
        c.drawCircle(x, y, (radius + 1) * dp / scale(), paint);
        paint.setColor(color);
        c.drawCircle(x, y, radius * dp / scale(), paint);
    }
    @Override
    protected void onDraw(Canvas c) {
        super.onDraw(c);
        c.drawColor(OCEAN);
        float s = scale(), halfWidth = getWidth() / (2 * s), halfHeight = getHeight() / (2 * s);
        c.translate(getWidth() / 2f, getHeight() / 2f);
        c.scale(s, s);
        c.translate(-lon, -south);
        int first = (int) Math.floor((lon - halfWidth + 180) / 360),
            last = (int) Math.floor((lon + halfWidth + 180) / 360);
        for (int world = first; world <= last; world++) {
            c.save();
            c.translate(world * 360, 0);
            visible.set(lon - halfWidth - world * 360, south - halfHeight, lon + halfWidth - world * 360,
                south + halfHeight);
            for (Shape item : atlas) {
                if (!RectF.intersects(visible, item.bounds) || zoom + 0.01 < item.minimumScale)
                    continue;
                if (item.style == 0 || item.style == 1 || item.style == 4)
                    path(c, item, item.style == 4 ? OCEAN : LAND, true, 0);
                if (item.style != 1)
                    path(c, item, item.style == 3 ? 0xffbbc4bd : EDGE, false,
                        item.style == 3 ? .5f : .7f);
            }
            boolean large = false;
            for (Shape item : target) {
                if (item.style != 2)
                    path(c, item, (tone & 0xffffff) | 0x77000000, true, 0);
                path(c, item, tone, false, 2);
                if (Math.max(item.bounds.width(), item.bounds.height()) * s > 12 * dp)
                    large = true;
            }
            if (!large)
                dot(c, center, tone, 5);
            for (int i = 0; i < pins.length(); i++) {
                JSONArray pt = pins.optJSONArray(i);
                if (i > 0) {
                    JSONArray prev = pins.optJSONArray(i - 1);
                    paint.setStyle(Paint.Style.STROKE);
                    paint.setColor(0xffb36a3e);
                    paint.setStrokeWidth(2 * dp / s);
                    c.drawLine((float) prev.optDouble(0), -(float) prev.optDouble(1),
                        (float) pt.optDouble(0), -(float) pt.optDouble(1), paint);
                }
                dot(c, pt, 0xffb36a3e, 4);
            }
            c.restore();
        }
    }
}
