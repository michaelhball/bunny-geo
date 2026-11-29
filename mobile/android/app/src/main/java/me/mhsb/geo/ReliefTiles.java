package me.mhsb.geo;

import android.content.res.AssetManager;
import android.graphics.*;
import android.util.LruCache;
import java.io.*;
import java.util.*;
import java.util.concurrent.*;

/** Local EPSG:4326 tiles shared with the web atlas. Decode off the gesture thread. */
final class ReliefTiles {
    private final AssetManager assets;
    private final AtlasView map;
    private final ExecutorService loader=Executors.newSingleThreadExecutor();
    private final Set<String> pending=new HashSet<>(), absent=new HashSet<>();
    private final LruCache<String,Bitmap> cache=new LruCache<String,Bitmap>(16*1024*1024) {
        @Override protected int sizeOf(String key,Bitmap value){return value.getByteCount();}
    };
    private final Paint paint=new Paint(Paint.FILTER_BITMAP_FLAG);
    private final RectF rect=new RectF();
    private boolean closed;
    ReliefTiles(AtlasView map){this.map=map;assets=map.getContext().getAssets();}
    void close(){closed=true;loader.shutdownNow();cache.evictAll();}
    private void drawBand(Canvas canvas,RectF visible,int z,boolean nz) {
        int rows=1<<z;
        float side=180f/rows;
        int x0=Math.max(0,(int)Math.floor((visible.left+180)/side));
        int x1=Math.min(rows*2-1,(int)Math.floor((visible.right+180)/side));
        int y0=Math.max(0,(int)Math.floor((visible.top+90)/side));
        int y1=Math.min(rows-1,(int)Math.floor((visible.bottom+90)/side));
        for(int x=x0;x<=x1;x++) for(int y=y0;y<=y1;y++){
            float left=x*side-180,top=y*side-90;
            rect.set(left,top,left+side,top+side);
            if(nz && !(left<179 && rect.right>165 && top<48 && rect.bottom>33)) continue;
            String key="terrain/"+(nz?"nz":"world")+"/"+z+"/"+x+"/"+y+".webp";
            Bitmap image=cache.get(key);
            if(image!=null) canvas.drawBitmap(image,null,rect,paint);
            else if(!closed && !absent.contains(key) && pending.add(key)) loader.execute(()->load(key));
        }
    }
    private void load(String key) {
        Bitmap tile=null;
        try(InputStream in=assets.open(key)){tile=BitmapFactory.decodeStream(in);}
        catch(IOException ignored){ /* Regional coverage ends at the coast. */ }
        Bitmap decoded=tile;
        map.post(()->{
            if(closed) return;
            pending.remove(key);
            if(decoded==null) absent.add(key);
            else {cache.put(key,decoded); map.postInvalidateOnAnimation();}
        });
    }
    void draw(Canvas c, RectF bounds,float pixelsPerDegree) {
        int level=(int)Math.round(Math.log(pixelsPerDegree*180/256)/Math.log(2));
        drawBand(c,bounds,Math.min(4,Math.max(0,level)),false);
        if(level>=5) drawBand(c,bounds,Math.min(6,level),true);
    }
}
