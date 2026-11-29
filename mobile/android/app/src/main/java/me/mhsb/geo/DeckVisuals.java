package me.mhsb.geo;

import android.content.Context;
import android.graphics.*;
import android.view.View;
import android.widget.ImageView;
import com.caverock.androidsvg.SVG;
import java.util.*;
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

    static View outline(Context context, JSONObject geometry) {
        List<Path> parts=new ArrayList<>();
        RectF box=new RectF();
        try {
            JSONArray coords=geometry.getJSONArray("coordinates");
            JSONArray polygons="Polygon".equals(geometry.getString("type")) ? new JSONArray().put(coords) : coords;
            List<Double> longs=new ArrayList<>();
            double north=-90,south=90;
            for(int i=0;i<polygons.length();i++) {
                JSONArray ring=polygons.getJSONArray(i).getJSONArray(0);
                for(int j=0;j<ring.length();j++) {
                    JSONArray pt=ring.getJSONArray(j);
                    longs.add(pt.getDouble(0)); north=Math.max(north,pt.getDouble(1)); south=Math.min(south,pt.getDouble(1));
                }
            }
            Collections.sort(longs);
            double west=longs.get(0),gap=west+360-longs.get(longs.size()-1);
            for(int i=1;i<longs.size();i++) {
                double delta=longs.get(i)-longs.get(i-1);
                if(delta>gap) {gap=delta;west=longs.get(i);}
            }
            double latitudeScale=Math.cos(Math.toRadians((north+south)/2));
            for(int i=0;i<polygons.length();i++) {
                Path path=new Path(); path.setFillType(Path.FillType.EVEN_ODD);
                JSONArray rings=polygons.getJSONArray(i);
                for(int j=0;j<rings.length();j++) {
                    JSONArray ring=rings.getJSONArray(j);
                    for(int k=0;k<ring.length();k++) {
                        JSONArray pt=ring.getJSONArray(k);
                        double lon=pt.getDouble(0)-west;
                        float x=(float)((lon<0 ? lon+360 : lon)*latitudeScale), y=(float)(north-pt.getDouble(1));
                        if(k==0) path.moveTo(x,y); else path.lineTo(x,y);
                    }
                    path.close();
                }
                RectF bounds=new RectF(); path.computeBounds(bounds,true); box.union(bounds); parts.add(path);
            }
        } catch(JSONException e) { throw new IllegalArgumentException("Invalid outline",e); }
        View view=new View(context) {
            final Paint paint=new Paint(Paint.ANTI_ALIAS_FLAG);
            @Override protected void onDraw(Canvas c) {
                float scale=.9f*Math.min(getWidth()/Math.max(.00001f,box.width()),getHeight()/Math.max(.00001f,box.height()));
                c.save(); c.translate(getWidth()/2f,getHeight()/2f); c.scale(scale,scale); c.translate(-box.centerX(),-box.centerY());
                paint.setColor(AtlasView.GREEN);
                for(Path p:parts)c.drawPath(p,paint);
                c.restore();
            }
        };
        view.setContentDescription("Country outline"); return view;
    }
}
