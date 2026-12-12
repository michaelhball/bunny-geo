package me.mhsb.geo;

import android.annotation.SuppressLint;
import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.DashPathEffect;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RectF;
import java.util.Set;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.Map;
import android.view.GestureDetector;
import android.view.MotionEvent;
import android.view.ScaleGestureDetector;
import android.view.View;
import java.io.BufferedInputStream;
import java.io.DataInputStream;
import java.io.IOException;
import java.io.InputStream;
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
    interface MovePin {
        void move(int index, double longitude, double latitude);
    }
    interface Stroke {
        /** A finished stroke of a drawn line, as longitude and latitude pairs. */
        void drawn(JSONArray points);
    }
    // The drawn line's colour, the colour of its stretches too far from the river or crest, and the
    // crest's colour, as on the website.
    static final int LINE = 0xffa45631, APART = 0x8ce3a336, CREST = 0xff2f4f5c;
    static final int GREEN = 0xff397451, RED = 0xffb7453f, OCEAN = 0xffd9eaf2;
    static final class Shape {
        final Path path = new Path();
        final RectF bounds = new RectF();
        final int style;
        final int minZoom;
        /** Land polygons name their country or territory and keep x, y pairs for tap tests. */
        String name;
        float[][] rings;
        /** The outline, when it differs from the filled path: a place cut at 180° leaves the cut edges out. */
        Path outline;
        Shape(int style, int minZoom) {
            this.style = style;
            this.minZoom = minZoom;
            path.setFillType(Path.FillType.EVEN_ODD);
        }
        void finish() {
            path.computeBounds(bounds, true);
        }
        Path stroke() {
            return outline != null ? outline : path;
        }
        boolean contains(float x, float y) {
            if (rings == null || !bounds.contains(x, y)) return false;
            boolean inside = false;
            for (float[] ring : rings) {
                for (int i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
                    float ay = ring[i + 1], by = ring[j + 1];
                    if ((ay > y) != (by > y) && x < (ring[j] - ring[i]) * (y - ay) / (by - ay) + ring[i])
                        inside = !inside;
                }
            }
            return inside;
        }
        /**
         * Returns the distance in degrees from a point to the nearest edge, or infinity when the bounds
         * lie farther than reach. The shape repeats every 360 degrees east and west, as the map draws it.
         */
        float distance(float x, float y, float reach) {
            float nearest = Float.POSITIVE_INFINITY;
            if (rings == null || y < bounds.top - reach || y > bounds.bottom + reach) return nearest;
            for (float copy = -360; copy <= 360; copy += 360) {
                float px = x - copy;
                if (px < bounds.left - reach || px > bounds.right + reach) continue;
                for (float[] ring : rings) {
                    for (int i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2)
                        nearest = Math.min(nearest, squaredToSegment(px, y, ring[j], ring[j + 1], ring[i], ring[i + 1]));
                }
            }
            return (float) Math.sqrt(nearest);
        }
        private static float squaredToSegment(float x, float y, float ax, float ay, float bx, float by) {
            float dx = bx - ax, dy = by - ay, length = dx * dx + dy * dy;
            float t = length == 0 ? 0 : limit(((x - ax) * dx + (y - ay) * dy) / length, 0, 1);
            float ex = x - ax - t * dx, ey = y - ay - t * dy;
            return ex * ex + ey * ey;
        }
    }
    static List<Shape> load(Context context) throws IOException {
        return load(context.getAssets().open("world.bin"));
    }
    static List<Shape> load(InputStream stream) throws IOException {
        List<Shape> shapes = new ArrayList<>();
        try (DataInputStream in = new DataInputStream(new BufferedInputStream(stream))) {
            for (int type; (type = in.readUnsignedByte()) != 255;) {
                Shape shape = new Shape(type, in.readUnsignedByte());
                int rings = in.readInt();
                boolean land = type == 0 || type == 1;
                if (land) shape.rings = new float[rings][];
                for (int r = 0; r < rings; r++) {
                    int count = in.readInt();
                    float[] ring = land ? new float[count * 2] : null;
                    for (int i = 0; i < count; i++) {
                        float x = in.readFloat(), y = in.readFloat();
                        if (i == 0)
                            shape.path.moveTo(x, y);
                        else
                            shape.path.lineTo(x, y);
                        if (ring != null) {
                            ring[2 * i] = x;
                            ring[2 * i + 1] = y;
                        }
                    }
                    if (land) shape.rings[r] = ring;
                    if (type != 2 && type != 3)
                        shape.path.close();
                }
                shape.finish();
                shapes.add(shape);
            }
            // Land polygons come first, grouped by country or territory in the order listed here.
            int next = 0;
            for (int features = in.readInt(); features > 0; features--) {
                String name = in.readUTF();
                List<Shape> pieces = new ArrayList<>();
                for (int polygons = in.readInt(); polygons > 0; polygons--) {
                    Shape piece = shapes.get(next++);
                    piece.name = name;
                    pieces.add(piece);
                }
                DateLine.hideCuts(pieces);
            }
        }
        return shapes;
    }

    private AtlasTiles tiles;
    private List<Shape> atlas = Collections.emptyList();
    private final List<Shape> target = new ArrayList<>();
    private final List<Shape> pointed = new ArrayList<>();
    private String label;
    private double labelLon, labelLat;
    /** The last browse tap, the view it was made in, and the places named by taps at that spot. */
    private double tapLon, tapLat;
    private float tapViewLon = Float.NaN, tapViewSouth, tapScale;
    private final Set<String> tapNamed = new HashSet<>();
    private final Paint labelText = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final RectF labelBox = new RectF();
    static final class Country {
        String id;
        float span;
        double markerX, markerY;
        final List<Shape> shapes = new ArrayList<>();
        final JSONArray polygons = new JSONArray();
    }
    private final List<Country> countries = new ArrayList<>();
    private Set<String> solved = Collections.emptySet();
    private String selected = "";
    // A desert countries card colours each country by its index in these lists, in place of the
    // game's colours: not tapped, tapped, and after the check right, missed and wrong.
    static final int TAPPED = 1, RIGHT = 2, MISSED = 3, WRONG = 4;
    private static final int[] TONE_EDGE = {0xff175c69, 0xff804b11, 0xff307058, 0xffbc4141, 0xffbc4141};
    private static final int[] TONE_FILL = {0xff9bd3d9, 0xfff6c56a, 0xff76a489, 0xfff3d0cc, 0xffdf7771};
    private Map<String, Integer> countryTones;
    private JSONArray countriesSource;
    // A place drawn dashed over the countries: the desert, river or range on a checked countries card.
    private final List<Shape> overlay = new ArrayList<>();
    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final float dp;
    private ReliefTiles reliefTiles;
    private boolean reliefVisible;
    void setRelief(boolean enabled) {
        reliefVisible=enabled;
        if(enabled && reliefTiles==null) reliefTiles=new ReliefTiles(this);
        invalidate();
    }
    void release() { if (reliefTiles!=null) reliefTiles.close(); if (tiles!=null) tiles.close(); }
    double[] viewport() { return new double[]{lon,-south,getWidth()/scale()}; }
    private float lon = 0, south = -10, zoom = 1;
    private float scaleBeforeResize;
    private int tone = GREEN;
    private JSONArray center, pins = new JSONArray();
    // A large desert's centre and the distance from it, in km, that a pin may land: drawn with a
    // checked answer.
    private JSONArray targetCenter;
    private double targetKm;
    private final Paint targetPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private float targetDashScale;
    private final RectF visible = new RectF();
    Tap onTap;
    MovePin onMovePin;
    /** Set while a line question takes a line drawn with one finger; two fingers then move the map. */
    Stroke onStroke;
    // A drawn line's finished strokes, the stroke under the finger with its points as x, y pairs,
    // and a checked line's stretches too far apart and its crest, all in map coordinates.
    private final List<Path> strokes = new ArrayList<>(), apart = new ArrayList<>(), crest = new ArrayList<>();
    private final Path ink = new Path();
    private float[] inkPoints = new float[512];
    private int inkLength;
    private float focusX, focusY;
    private final Paint linePaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private int grabbedPin = -1;
    private float pinOffsetX, pinOffsetY;
    private boolean movingPin;
    private final GestureDetector drag;
    private final ScaleGestureDetector pinch;
    private boolean multiple;
    AtlasView(Context context) {
        super(context);
        dp = getResources().getDisplayMetrics().density;
        labelText.setColor(0xff315565);
        labelText.setTextSize(14 * getResources().getDisplayMetrics().scaledDensity);
        setContentDescription("World map");
        setClickable(true);
        linePaint.setStyle(Paint.Style.STROKE);
        linePaint.setStrokeCap(Paint.Cap.ROUND);
        linePaint.setStrokeJoin(Paint.Join.ROUND);
        drag = new GestureDetector(context, new GestureDetector.SimpleOnGestureListener() {
            @Override
            public boolean onDown(MotionEvent e) {
                return true;
            }
            @Override
            public boolean onScroll(MotionEvent start, MotionEvent end, float dx, float dy) {
                if (grabbedPin >= 0 && !multiple && onMovePin != null) {
                    movingPin = true;
                    moveGrabbedPin(end);
                } else if (!pinch.isInProgress() && !multiple) {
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
    // The gesture detector calls performClick when it confirms a tap.
    @SuppressLint("ClickableViewAccessibility")
    @Override
    public boolean onTouchEvent(MotionEvent event) {
        if (onStroke != null) return drawTouch(event);
        int action = event.getActionMasked();
        if (action == MotionEvent.ACTION_DOWN) {
            multiple = false;
            movingPin = false;
            grabbedPin = onMovePin == null ? -1 : findPin(event.getX(), event.getY());
        }
        if (event.getPointerCount() > 1) {
            multiple = true;
            grabbedPin = -1;
        }
        pinch.onTouchEvent(event);
        drag.onTouchEvent(event);
        if (action == MotionEvent.ACTION_UP && movingPin && grabbedPin >= 0 && onMovePin != null)
            moveGrabbedPin(event);
        if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) grabbedPin = -1;
        return true;
    }
    /** One finger draws a stroke. Two fingers move and zoom the map, and drop a stroke begun. */
    private boolean drawTouch(MotionEvent event) {
        pinch.onTouchEvent(event);
        switch (event.getActionMasked()) {
            case MotionEvent.ACTION_DOWN:
                multiple = false;
                inkLength = 0;
                ink.rewind();
                addInk(event.getX(), event.getY());
                break;
            case MotionEvent.ACTION_POINTER_DOWN:
            case MotionEvent.ACTION_POINTER_UP:
                multiple = true;
                inkLength = 0;
                ink.rewind();
                setFocus(event);
                postInvalidateOnAnimation();
                break;
            case MotionEvent.ACTION_MOVE:
                if (multiple) {
                    float x = focusX, y = focusY;
                    setFocus(event);
                    lon = wrap(lon - (focusX - x) / scale());
                    south = limit(south - (focusY - y) / scale(), -85, 85);
                    postInvalidateOnAnimation();
                } else if (inkLength > 0) {
                    for (int i = 0; i < event.getHistorySize(); i++) addInk(event.getHistoricalX(i), event.getHistoricalY(i));
                    addInk(event.getX(), event.getY());
                }
                break;
            case MotionEvent.ACTION_UP:
                if (!multiple) finishInk();
                break;
            case MotionEvent.ACTION_CANCEL:
                inkLength = 0;
                ink.rewind();
                postInvalidateOnAnimation();
                break;
            default:
                break;
        }
        return true;
    }
    /** The middle of the fingers on the map, leaving out one that is lifting. */
    private void setFocus(MotionEvent event) {
        int lifting = event.getActionMasked() == MotionEvent.ACTION_POINTER_UP ? event.getActionIndex() : -1;
        float x = 0, y = 0;
        int count = 0;
        for (int i = 0; i < event.getPointerCount(); i++) {
            if (i == lifting) continue;
            x += event.getX(i);
            y += event.getY(i);
            count++;
        }
        if (count > 0) {
            focusX = x / count;
            focusY = y / count;
        }
    }
    /** Adds a point under the finger to the stroke, once the finger has moved 2 dp. */
    private void addInk(float x, float y) {
        float s = scale(), mapX = lon + (x - getWidth() / 2f) / s, mapY = south + (y - getHeight() / 2f) / s;
        if (inkLength >= 2 && Math.hypot(mapX - inkPoints[inkLength - 2], mapY - inkPoints[inkLength - 1]) * s < 2 * dp) return;
        if (inkLength == inkPoints.length) inkPoints = java.util.Arrays.copyOf(inkPoints, 2 * inkLength);
        inkPoints[inkLength++] = mapX;
        inkPoints[inkLength++] = mapY;
        if (inkLength == 2) ink.moveTo(mapX, mapY);
        else ink.lineTo(mapX, mapY);
        postInvalidateOnAnimation();
    }
    /** Hands a stroke at least 8 dp long to onStroke, keeping the points that move it by over 1 dp. */
    private void finishInk() {
        float s = scale(), length = 0;
        for (int i = 2; i < inkLength; i += 2)
            length += (float) Math.hypot(inkPoints[i] - inkPoints[i - 2], inkPoints[i + 1] - inkPoints[i - 1]) * s;
        if (length >= 8 * dp && onStroke != null) {
            float[] kept = simplify(java.util.Arrays.copyOf(inkPoints, inkLength), dp / s);
            JSONArray points = new JSONArray();
            for (int i = 0; i < kept.length; i += 2)
                points.put(new JSONArray(java.util.Arrays.asList(Math.round(wrap(kept[i]) * 1e4) / 1e4,
                    Math.round(limit(-kept[i + 1], -90, 90) * 1e4) / 1e4)));
            onStroke.drawn(points);
        }
        inkLength = 0;
        ink.rewind();
        postInvalidateOnAnimation();
    }
    /** The points of a line, as x, y pairs, that move it by more than tolerance (Douglas–Peucker). */
    static float[] simplify(float[] xy, float tolerance) {
        int count = xy.length / 2;
        if (count <= 2) return xy;
        boolean[] keep = new boolean[count];
        keep[0] = keep[count - 1] = true;
        int[] stack = new int[2 * count];
        int top = 0, kept = 2;
        stack[top++] = 0;
        stack[top++] = count - 1;
        while (top > 0) {
            int last = stack[--top], first = stack[--top];
            float ax = xy[2 * first], ay = xy[2 * first + 1], dx = xy[2 * last] - ax, dy = xy[2 * last + 1] - ay;
            float length = (float) Math.hypot(dx, dy), worst = tolerance;
            int farthest = -1;
            for (int i = first + 1; i < last; i++) {
                float px = xy[2 * i] - ax, py = xy[2 * i + 1] - ay;
                float distance = length == 0 ? (float) Math.hypot(px, py) : Math.abs(px * dy - py * dx) / length;
                if (distance > worst) {
                    worst = distance;
                    farthest = i;
                }
            }
            if (farthest < 0) continue;
            keep[farthest] = true;
            kept++;
            stack[top++] = first;
            stack[top++] = farthest;
            stack[top++] = farthest;
            stack[top++] = last;
        }
        float[] out = new float[2 * kept];
        for (int i = 0, k = 0; i < count; i++) {
            if (!keep[i]) continue;
            out[k++] = xy[2 * i];
            out[k++] = xy[2 * i + 1];
        }
        return out;
    }
    /** Draws a drawn line's finished strokes, given as lists of longitude and latitude pairs. */
    void setStrokes(JSONArray lines) {
        strokes.clear();
        addLines(strokes, lines);
        invalidate();
    }
    /** Shows a checked line's stretches too far from the river or crest, and the crest; null clears them. */
    void setTraceResult(JSONObject trace) {
        apart.clear();
        crest.clear();
        if (trace != null) {
            addLines(apart, trace.optJSONArray("off"));
            addLines(apart, trace.optJSONArray("missed"));
            addLines(crest, trace.optJSONArray("crest"));
        }
        invalidate();
    }
    /** Adds a path for each line of longitude and latitude pairs, continuing across 180°. */
    private static void addLines(List<Path> paths, JSONArray lines) {
        for (int i = 0; lines != null && i < lines.length(); i++) {
            JSONArray line = lines.optJSONArray(i);
            if (line == null || line.length() < 2) continue;
            Path path = new Path();
            float previous = 0;
            for (int k = 0; k < line.length(); k++) {
                JSONArray point = line.optJSONArray(k);
                if (point == null) continue;
                float x = (float) point.optDouble(0), y = -(float) point.optDouble(1);
                if (k > 0) x += 360 * Math.round((previous - x) / 360);
                if (k == 0) path.moveTo(x, y);
                else path.lineTo(x, y);
                previous = x;
            }
            paths.add(path);
        }
    }
    /** Draws lines in map coordinates with round ends, a width in dp, dotted when dotted is set. */
    private void drawLines(Canvas c, List<Path> lines, int color, float width, boolean dotted, float s) {
        if (lines.isEmpty()) return;
        linePaint.setColor(color);
        linePaint.setStrokeWidth(width * dp / s);
        linePaint.setPathEffect(dotted ? new DashPathEffect(new float[] {0, 5 * dp / s}, 0) : null);
        for (Path line : lines) c.drawPath(line, linePaint);
        linePaint.setPathEffect(null);
    }
    private int findPin(float x, float y) {
        float s = scale();
        float touchLon = lon + (x - getWidth()/2f) / s;
        float touchSouth = south + (y - getHeight()/2f) / s;
        double closest = 24 * dp;
        int hit = -1;
        for (int i = 0; i < pins.length(); i++) {
            JSONArray point = pins.optJSONArray(i);
            if (point == null) continue;
            float dx = wrap((float)point.optDouble(0) - touchLon) * s;
            float dy = (-(float)point.optDouble(1) - touchSouth) * s;
            double distance = Math.hypot(dx, dy);
            if (distance <= closest) {
                closest = distance;
                hit = i;
                pinOffsetX = dx;
                pinOffsetY = dy;
            }
        }
        return hit;
    }
    private void moveGrabbedPin(MotionEvent event) {
        float x = wrap(lon + (event.getX() + pinOffsetX - getWidth()/2f) / scale());
        float y = limit(-(south + (event.getY() + pinOffsetY - getHeight()/2f) / scale()), -90, 90);
        onMovePin.move(grabbedPin, x, y);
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
    void preserveDetailOnResize() {
        // Keep the overview fitted. For a zoomed map, reveal more area at the same detail.
        scaleBeforeResize = zoom > 1 ? scale() : 0;
    }
    @Override protected void onSizeChanged(int width, int height, int oldWidth, int oldHeight) {
        super.onSizeChanged(width, height, oldWidth, oldHeight);
        if (scaleBeforeResize > 0 && width > 0 && height > 0)
            zoom = limit(scaleBeforeResize / Math.min(width / 360f, height / 180f), 1, 2048);
        scaleBeforeResize = 0;
    }
    void zoomAt(float factor, float x, float y) {
        float before = scale();
        zoom = limit(zoom * factor, 1, 2048);
        lon = wrap(lon + (x - getWidth() / 2f) * (1 / before - 1 / scale()));
        south = limit(south + (y - getHeight() / 2f) * (1 / before - 1 / scale()), -90, 90);
        invalidate();
    }
    void setAtlas(List<Shape> shapes) {
        if (tiles != null) tiles.close();
        tiles = new AtlasTiles(this, shapes, dp);
        atlas = shapes;
        invalidate();
    }
    /**
     * Shades the country or territory at a point and labels it there, as hovering does on the website.
     * A tap in the sea names the place whose outline lies within 16 dp on screen. Further taps within
     * 8 dp of the last one, with the map unmoved, name the other places in reach one after another.
     */
    String pointAt(double longitude, double latitude) {
        pointed.clear();
        label = null;
        float s = scale();
        boolean again = lon == tapViewLon && south == tapViewSouth && s == tapScale
            && Math.hypot(wrap((float) (longitude - tapLon)), latitude - tapLat) * s <= 8 * dp;
        if (!again) tapNamed.clear();
        tapLon = longitude;
        tapLat = latitude;
        tapViewLon = lon;
        tapViewSouth = south;
        tapScale = s;
        List<String> names = placesNear((float) longitude, (float) -latitude, 16 * dp / s);
        String hit = null;
        for (String name : names) {
            if (!tapNamed.contains(name)) {
                hit = name;
                break;
            }
        }
        if (hit == null) {
            tapNamed.clear();
            if (!names.isEmpty()) hit = names.get(0);
        }
        if (hit != null) {
            tapNamed.add(hit);
            for (Shape shape : atlas) if (hit.equals(shape.name)) pointed.add(shape);
            showLabel(hit, longitude, latitude);
        }
        invalidate();
        return hit;
    }
    /**
     * Lists the places a tap could mean: those containing the point, smallest bounds first,
     * then those whose outline lies within reach degrees, nearest first.
     */
    private List<String> placesNear(float x, float y, float reach) {
        List<Shape> inside = new ArrayList<>();
        Map<String, Float> distances = new HashMap<>();
        for (Shape shape : atlas) {
            if (shape.name == null) continue;
            if (shape.contains(x, y)) {
                inside.add(shape);
            } else {
                float distance = shape.distance(x, y, reach);
                if (distance <= reach) distances.merge(shape.name, distance, Math::min);
            }
        }
        inside.sort(Comparator.comparingDouble(shape -> shape.bounds.width() * shape.bounds.height()));
        List<Map.Entry<String, Float>> near = new ArrayList<>(distances.entrySet());
        near.sort(Map.Entry.comparingByValue());
        Set<String> names = new LinkedHashSet<>();
        for (Shape shape : inside) names.add(shape.name);
        for (Map.Entry<String, Float> entry : near) names.add(entry.getKey());
        return new ArrayList<>(names);
    }
    void showLabel(String text, double longitude, double latitude) {
        label = text;
        labelLon = longitude;
        labelLat = latitude;
        if (text != null) announceForAccessibility(text);
        invalidate();
    }
    void clearLabel() {
        pointed.clear();
        tapNamed.clear();
        label = null;
        invalidate();
    }
    /** Shows a dashed circle of a radius in km around a centre, with the centre; null clears it. */
    void setTarget(JSONArray centerPoint, double km) {
        targetCenter = km > 0 ? centerPoint : null;
        targetKm = km;
        invalidate();
    }
    /** A 2 dp dashed line in a colour, at map scale s. */
    private Paint dashed(int color, float s) {
        if (targetDashScale != s) {
            targetPaint.setPathEffect(new DashPathEffect(new float[] {6 * dp / s, 5 * dp / s}, 0));
            targetDashScale = s;
        }
        targetPaint.setStyle(Paint.Style.STROKE);
        targetPaint.setStrokeWidth(2 * dp / s);
        targetPaint.setColor(color);
        return targetPaint;
    }
    /** Draws the target circle, an ellipse on this map's longitude and latitude grid. */
    private void drawTarget(Canvas c, float s) {
        if (targetCenter == null) return;
        float x = (float) targetCenter.optDouble(0), y = -(float) targetCenter.optDouble(1);
        float north = (float) (targetKm / 111.195);
        float east = north / (float) Math.max(.05, Math.cos(Math.toRadians(y)));
        c.drawOval(x - east, y - north, x + east, y + north, dashed(tone, s));
        dot(c, targetCenter, tone, 5);
    }
    /** Draws the overlay place dashed, an area with a light fill as well. */
    private void drawOverlay(Canvas c, float s) {
        for (Shape shape : overlay) {
            if (!RectF.intersects(visible, shape.bounds)) continue;
            if (shape.style != 2) path(c, shape, 0x4d98763c, true, 0);
            c.drawPath(shape.stroke(), dashed(0xff5b3c11, s));
        }
    }
    void setPins(JSONArray values) {
        if (values != pins) grabbedPin = -1;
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
        fitPlace(point, 64);
    }
    /** Centres the highlighted place and shows it with about as much surrounding land again on each side. */
    void fitPlace(JSONArray point, float maxZoom) {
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
            1, maxZoom);
        invalidate();
    }
    /**
     * Moves the map as little as possible so the highlighted answer and the pins show in full.
     * The map zooms out only when they cannot fit at the current zoom, and never zooms in.
     */
    void showAnswer() {
        float width = getWidth(), height = getHeight();
        if (width <= 0 || height <= 0) return;
        RectF box = new RectF();
        boolean found = false;
        for (Shape shape : target) found = include(box, found, shape.bounds.left, shape.bounds.top, shape.bounds.right, shape.bounds.bottom);
        if (target.isEmpty() && center != null)
            found = include(box, found, (float) center.optDouble(0), -(float) center.optDouble(1), (float) center.optDouble(0), -(float) center.optDouble(1));
        for (int i = 0; i < pins.length(); i++) {
            JSONArray pin = pins.optJSONArray(i);
            if (pin != null) found = include(box, found, (float) pin.optDouble(0), -(float) pin.optDouble(1), (float) pin.optDouble(0), -(float) pin.optDouble(1));
        }
        if (!found) return;
        float margin = 28 * dp, s = scale();
        float halfWidth = (width / 2 - margin) / s, halfHeight = (height / 2 - margin) / s;
        if (box.width() > 2 * halfWidth || box.height() > 2 * halfHeight) {
            float base = Math.min(width / 360f, height / 180f);
            zoom = limit(Math.min((width - 2 * margin) / (base * Math.max(box.width(), .01f)),
                (height - 2 * margin) / (base * Math.max(box.height(), .01f))), 1, zoom);
            lon = wrap(box.centerX());
            south = box.centerY();
        } else {
            if (box.left < lon - halfWidth) lon = box.left + halfWidth;
            else if (box.right > lon + halfWidth) lon = box.right - halfWidth;
            if (box.top < south - halfHeight) south = box.top + halfHeight;
            else if (box.bottom > south + halfHeight) south = box.bottom - halfHeight;
            lon = wrap(lon);
        }
        invalidate();
    }
    /** Adds a box to the answer's extent, using the copy of the world nearest the centre of the view. */
    private boolean include(RectF box, boolean found, float left, float top, float right, float bottom) {
        float shift = 360 * Math.round((lon - (left + right) / 2) / 360);
        if (found) box.union(left + shift, top, right + shift, bottom);
        else box.set(left + shift, top, right + shift, bottom);
        return true;
    }
    private JSONObject highlightedGeometry;
    void highlight(JSONObject geometry, JSONArray point, int color) throws JSONException {
        tone = color;
        center = point;
        if (geometry == highlightedGeometry) {
            if (geometry != null && "Point".equals(geometry.optString("type"))) center = geometry.optJSONArray("coordinates");
            invalidate();
            return;
        }
        highlightedGeometry = geometry;
        target.clear();
        if (geometry != null) {
            JSONArray coords = geometry.getJSONArray("coordinates");
            switch (geometry.getString("type")) {
                case "Point":
                    center = coords;
                    break;
                case "Polygon":
                    target.addAll(areas(new JSONArray().put(coords)));
                    break;
                case "MultiPolygon":
                    target.addAll(areas(coords));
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
    /** Builds one shape for each polygon of a place, and leaves cuts at 180° out of their outlines. */
    static List<Shape> areas(JSONArray polygons) throws JSONException {
        List<Shape> areas = new ArrayList<>();
        for (int i = 0; i < polygons.length(); i++) areas.add(polygon(polygons.getJSONArray(i)));
        DateLine.hideCuts(areas);
        return areas;
    }
    private static Shape polygon(JSONArray rings) throws JSONException {
        Shape area = new Shape(0, 0);
        area.rings = new float[rings.length()][];
        for (int r = 0; r < rings.length(); r++) {
            JSONArray coords = rings.getJSONArray(r);
            float[] ring = new float[2 * coords.length()];
            for (int i = 0; i < coords.length(); i++) {
                JSONArray pt = coords.getJSONArray(i);
                ring[2 * i] = (float) pt.getDouble(0);
                ring[2 * i + 1] = -(float) pt.getDouble(1);
                if (i == 0) area.path.moveTo(ring[0], ring[1]);
                else area.path.lineTo(ring[2 * i], ring[2 * i + 1]);
            }
            area.path.close();
            area.rings[r] = ring;
        }
        area.finish();
        return area;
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
    void clearGame() {
        countries.clear();
        solved = Collections.emptySet();
        selected = "";
        countriesSource = null;
        countryTones = null;
        overlay.clear();
        clearLabel();
    }
    /** Shows a countries card's countries to tap, unless the map shows them already. */
    void showCountries(JSONArray places) {
        if (places == countriesSource) return;
        try {
            setCountries(prepareCountries(places));
            countriesSource = places;
        } catch (JSONException e) {
            clearGame();
        }
    }
    /** Clears the countries of a countries card, and leaves a game's countries alone. */
    void clearCardCountries() {
        if (countriesSource != null) clearGame();
    }
    /** Colours countries by tone, TAPPED to WRONG; a country the map leaves out is not tapped. */
    void setCountryTones(Map<String, Integer> tones) {
        countryTones = tones;
        invalidate();
    }
    /** Draws a place's outline dashed over the countries; null clears it. */
    void setOverlay(JSONObject geometry) {
        overlay.clear();
        JSONArray coordinates = geometry == null ? null : geometry.optJSONArray("coordinates");
        if (coordinates != null) {
            try {
                String type = geometry.optString("type");
                if (type.endsWith("LineString")) {
                    JSONArray lines = type.equals("LineString") ? new JSONArray().put(coordinates) : coordinates;
                    for (int i = 0; i < lines.length(); i++) {
                        Shape line = new Shape(2, 0);
                        ring(line, lines.getJSONArray(i), false);
                        line.finish();
                        overlay.add(line);
                    }
                } else {
                    overlay.addAll(areas("Polygon".equals(type) ? new JSONArray().put(coordinates) : coordinates));
                }
            } catch (JSONException e) {
                overlay.clear();
            }
        }
        invalidate();
    }
    /** Fits a frame of west, south, east and north given as numbers. */
    void fitGameRegion(JSONArray bounds) {
        fitGameRegion(new int[]{(int) Math.floor(bounds.optDouble(0)), (int) Math.floor(bounds.optDouble(1)),
            (int) Math.ceil(bounds.optDouble(2)), (int) Math.ceil(bounds.optDouble(3))});
    }
    void fitGameRegion(int[] bounds) {
        float width = getWidth(), height = getHeight();
        if (width <= 0 || height <= 0) return;
        lon = wrap((bounds[0]+bounds[2]) / 2f);
        south = -(bounds[1]+bounds[3]) / 2f;
        float pixelsPerDegree = Math.min((width-24*dp)/(bounds[2]-bounds[0]), (height-24*dp)/(bounds[3]-bounds[1]));
        zoom = limit(pixelsPerDegree / Math.min(width/360, height/180),1,32);
        invalidate();
    }
    static List<Country> prepareCountries(JSONArray places) throws JSONException {
        List<Country> countries = new ArrayList<>();
        for (int i=0;i<places.length();i++) {
            JSONObject place = places.getJSONObject(i), geo = place.getJSONObject("geometry");
            Country country = new Country();
            country.id = place.getString("id");
            JSONArray coordinates = geo.getJSONArray("coordinates");
            JSONArray polygons = geo.getString("type").equals("Polygon") ? new JSONArray().put(coordinates) : coordinates;
            List<Shape> pieces = areas(polygons);
            for(int j=0;j<pieces.size();j++) {
                Shape shape = pieces.get(j);
                country.shapes.add(shape);
                float span = Math.max(shape.bounds.width(),shape.bounds.height());
                if (span > country.span) {
                    country.span = span;
                    country.markerX = shape.bounds.centerX();
                    country.markerY = -shape.bounds.centerY();
                }
                country.polygons.put(polygons.getJSONArray(j));
            }
            countries.add(country);
        }
        countries.sort((a,b)->Float.compare(b.span,a.span));
        return countries;
    }
    void setCountries(List<Country> shapes) {
        clearGame();
        countries.addAll(shapes);
        invalidate();
    }
    void gameProgress(Set<String> ids,String current) {
        solved=ids; selected=current; invalidate();
    }
    /** Repeated taps cycle the targets under a point. Named targets count only when includeNamed is set. */
    String pickCountry(double x,double y,boolean includeNamed) {
        List<String> matches = targetsAt(x,y,includeNamed);
        return matches.isEmpty() ? null : matches.get((matches.indexOf(selected)+1)%matches.size());
    }
    /** Every target under a point, named or not, smallest first. Deserts overlap, so a tap can
     *  land on several. */
    List<String> pickAll(double x,double y) {
        return targetsAt(x,y,true);
    }
    private List<String> targetsAt(double x,double y,boolean includeNamed) {
        List<String> matches = new ArrayList<>();
        for(int i=countries.size()-1;i>=0;i--) {
            Country c=countries.get(i);
            if(!includeNamed && solved.contains(c.id)) continue;
            double dx=wrap((float)(x-c.markerX)),dy=y-c.markerY;
            boolean hit=c.span*scale()<19*dp && Math.hypot(dx,dy)*scale()<=14*dp;
            if(!hit) for(int j=0;j<c.shapes.size();j++) {
                if (!c.shapes.get(j).bounds.contains((float)x,(float)-y)) continue;
                JSONArray rings=c.polygons.optJSONArray(j);
                boolean inside=false;
                for(int k=0;k<rings.length();k++) if(insideRing(rings.optJSONArray(k),x,y)) inside=!inside;
                if(inside) {hit=true;break;}
            }
            if(hit) matches.add(c.id);
        }
        return matches;
    }
    private static boolean insideRing(JSONArray ring,double x,double y) {
        boolean inside=false;
        for(int i=0,j=ring.length()-1;i<ring.length();j=i++) {
            JSONArray a=ring.optJSONArray(i),b=ring.optJSONArray(j);
            double ay=a.optDouble(1),by=b.optDouble(1);
            if((ay>y)!=(by>y) && x<(b.optDouble(0)-a.optDouble(0))*(y-ay)/(by-ay)+a.optDouble(0))
                inside=!inside;
        }
        return inside;
    }
    void centerOn(JSONArray point) {
        lon=wrap((float)point.optDouble(0)); south=-(float)point.optDouble(1); invalidate();
    }
    // The continent game's colours, the same as the website's: countries still to name, the
    // selected country and named countries. The game's legend uses the edge colours.
    static final int GAME_EDGE=0xff175c69, GAME_FILL=0xff9bd3d9, PICKED_EDGE=0xff804b11, PICKED_FILL=0xfff6c56a,
        NAMED_EDGE=0xff4e6d50, NAMED_FILL=0xffa8bb98;
    private void drawCountry(Canvas c,Country country,float s) {
        boolean current=country.id.equals(selected), named=solved.contains(country.id);
        int edge=current?PICKED_EDGE:named?NAMED_EDGE:GAME_EDGE;
        int fill=current?PICKED_FILL:named?NAMED_FILL:GAME_FILL;
        if (countryTones != null) {
            int tone = countryTones.getOrDefault(country.id, 0);
            current = tone != 0;
            edge = TONE_EDGE[tone];
            fill = TONE_FILL[tone];
        }
        for(Shape shape:country.shapes) {
            if (!RectF.intersects(visible,shape.bounds)) continue;
            path(c,shape,fill,true,0); path(c,shape,edge,false,current?2.4f:1.35f);
        }
        if (country.span*s < 19*dp) {
            float x=(float)country.markerX, y=(float)-country.markerY;
            paint.setStyle(Paint.Style.FILL);
            paint.setColor(Color.WHITE);
            c.drawCircle(x,y,8*dp/s,paint);
            paint.setColor(edge);
            c.drawCircle(x,y,7*dp/s,paint);
            paint.setColor(fill);
            c.drawCircle(x,y,(current?4:5)*dp/s,paint);
        }
    }
    private void path(Canvas c, Shape item, int color, boolean fill, float width) {
        paint.setColor(color);
        paint.setStyle(fill ? Paint.Style.FILL : Paint.Style.STROKE);
        paint.setStrokeWidth(width * dp / scale());
        c.drawPath(fill ? item.path : item.stroke(), paint);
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
        c.save();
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
            if (tiles != null) tiles.draw(c, visible, s, zoom);
            if (reliefVisible) reliefTiles.draw(c,visible,s);
            for (Shape shape : pointed) {
                if (RectF.intersects(visible, shape.bounds)) path(c, shape, 0x4082a58e, true, 0);
            }
            Country active = null;
            for(Country country:countries) {
                if(country.id.equals(selected)) active=country;
                else drawCountry(c,country,s);
            }
            if(active!=null) drawCountry(c,active,s);
            drawOverlay(c, s);
            drawLines(c, apart, APART, 12, false, s);
            boolean large = false;
            for (Shape item : target) {
                if (item.style != 2)
                    path(c, item, (tone & 0xffffff) | (reliefVisible ? 0x22000000 : 0x77000000), true, 0);
                path(c, item, tone, false, 2);
                if (Math.max(item.bounds.width(), item.bounds.height()) * s > 12 * dp)
                    large = true;
            }
            if (!large)
                dot(c, center, tone, 5);
            drawTarget(c, s);
            drawLines(c, crest, CREST, 3, true, s);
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
            drawLines(c, strokes, LINE, 3, false, s);
            if (inkLength > 2) {
                linePaint.setColor(LINE);
                linePaint.setStrokeWidth(3 * dp / s);
                c.drawPath(ink, linePaint);
            }
            c.restore();
        }
        if (tiles != null) tiles.finishFrame();
        c.restore();
        if (label != null) drawLabel(c, s);
    }
    /** Draws the label beside its point like the website's map tooltip, kept inside the view. */
    private void drawLabel(Canvas c, float s) {
        float x = getWidth() / 2f + wrap((float) labelLon - lon) * s;
        float y = getHeight() / 2f + (-(float) labelLat - south) * s;
        if (x < 0 || x > getWidth() || y < 0 || y > getHeight()) return;
        float pad = 8 * dp, gap = 10 * dp, edge = 4 * dp;
        float width = labelText.measureText(label) + 2 * pad;
        Paint.FontMetrics metrics = labelText.getFontMetrics();
        float height = metrics.descent - metrics.ascent + 10 * dp;
        float left = x + gap + width <= getWidth() - edge ? x + gap : Math.max(edge, x - gap - width);
        float top = limit(y - height / 2, edge, Math.max(edge, getHeight() - edge - height));
        float radius = 4 * dp;
        paint.setStyle(Paint.Style.FILL);
        paint.setColor(0x22000000);
        labelBox.set(left, top + dp, left + width, top + height + dp);
        c.drawRoundRect(labelBox, radius, radius, paint);
        labelBox.offset(0, -dp);
        paint.setColor(Color.WHITE);
        c.drawRoundRect(labelBox, radius, radius, paint);
        paint.setStyle(Paint.Style.STROKE);
        paint.setStrokeWidth(dp);
        paint.setColor(0xffdfdad3);
        c.drawRoundRect(labelBox, radius, radius, paint);
        c.drawText(label, left + pad, top + 5 * dp - metrics.ascent, labelText);
    }
}
