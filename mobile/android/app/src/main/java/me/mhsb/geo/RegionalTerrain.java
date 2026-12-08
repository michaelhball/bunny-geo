package me.mhsb.geo;

import android.annotation.SuppressLint;
import android.app.AlertDialog;
import android.content.res.AssetManager;
import android.opengl.GLSurfaceView;
import android.opengl.GLU;
import android.view.*;
import java.io.*;
import java.nio.*;
import javax.microedition.khronos.egl.EGLConfig;
import javax.microedition.khronos.opengles.GL10;

/** Regional elevation mesh from the same SRTM15+ grid as the desktop terrain view. */
final class RegionalTerrain implements GLSurfaceView.Renderer {
    private static final int COLS=141, ROWS=105;
    private final FloatBuffer vertices, colors;
    private final ShortBuffer triangles;
    private volatile float yaw=0, tilt=36, distance=3;
    private RegionalTerrain(ShortBuffer grid,TerrainTable table,double longitude,double latitude,double degrees) {
        vertices=floats(ROWS*COLS*3);
        colors=floats(ROWS*COLS*4);
        triangles=ByteBuffer.allocateDirect((ROWS-1)*(COLS-1)*6*2).order(ByteOrder.nativeOrder()).asShortBuffer();
        double cosine=Math.max(.14,Math.cos(Math.toRadians(latitude)));
        double width=Math.min(150,Math.max(7/cosine,degrees)), depth=Math.min(90,width*cosine*.8);
        double north=Math.min(90,Math.max(-90+depth,latitude+depth/2)), km=width*cosine*111;
        for(int row=0;row<ROWS;row++) for(int col=0;col<COLS;col++){
            double x=col/(double)(COLS-1)-.5,z=row/(double)(ROWS-1);
            double gx=(longitude+x*width+180)*6-.5,gy=(90-north+depth*z)*6-.5;
            double h=height(grid,gx,gy);
            vertices.put((float)(2*x)).put((float)(Math.max(0,h)*2/(1000*km)*Math.min(30,km/55)))
                .put((float)((z-.5)*2*depth/(width*cosine)));
            double light=Math.max(.7,Math.min(1.14,1+(height(grid,gx-1,gy-1)-h)/4800));
            int color=table.meshColour(h);
            for(int shift:new int[]{16,8,0}) colors.put((float)Math.min(1,((color>>shift)&255)*light/255));
            colors.put(1);
            if(col+1<COLS && row+1<ROWS){
                short i=(short)(row*COLS+col);
                triangles.put(i).put((short)(i+COLS)).put((short)(i+1));
                triangles.put((short)(i+1)).put((short)(i+COLS)).put((short)(i+COLS+1));
            }
        }
        vertices.rewind();colors.rewind();triangles.rewind();
    }
    private static FloatBuffer floats(int n){return ByteBuffer.allocateDirect(n*4).order(ByteOrder.nativeOrder()).asFloatBuffer();}
    private static double height(ShortBuffer grid,double x,double y) {
        int col=(int)Math.floor(x);
        double dx=x-col;
        col=Math.floorMod(col,2160);int next=(col+1)%2160;
        y=Math.max(0,Math.min(1079,y));
        int top=(int)y, bottom=Math.min(1079,top+1);double dy=y-top;
        double a=grid.get(top*2160+col)*(1-dx)+grid.get(top*2160+next)*dx;
        double b=grid.get(bottom*2160+col)*(1-dx)+grid.get(bottom*2160+next)*dx;
        return a+(b-a)*dy;
    }
    static RegionalTerrain load(AssetManager assets,double lon,double lat,double width) throws IOException {
        byte[] values=new byte[2160*1080*2];
        try(DataInputStream in=new DataInputStream(assets.open("relief.i16"))){in.readFully(values);}
        return new RegionalTerrain(ByteBuffer.wrap(values).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer(),TerrainTable.of(assets),lon,lat,width);
    }
    // The terrain view has no tap action: a drag rotates it and a pinch zooms it.
    @SuppressLint("ClickableViewAccessibility")
    void show(StudyActivity app) {
        GLSurfaceView view=new GLSurfaceView(app);
        view.setRenderer(this);view.setRenderMode(GLSurfaceView.RENDERMODE_WHEN_DIRTY);
        GestureDetector drag=new GestureDetector(app,new GestureDetector.SimpleOnGestureListener(){
            @Override public boolean onDown(MotionEvent e){return true;}
            @Override public boolean onScroll(MotionEvent a,MotionEvent b,float dx,float dy){
                if(b.getPointerCount()==1){yaw-=dx*.25f;tilt=Math.max(5,Math.min(85,tilt-dy*.2f));view.requestRender();}
                return true;
            }
        });
        ScaleGestureDetector pinch=new ScaleGestureDetector(app,new ScaleGestureDetector.SimpleOnScaleGestureListener(){
            @Override public boolean onScale(ScaleGestureDetector d){
                distance=Math.max(.65f,Math.min(6,distance/d.getScaleFactor()));view.requestRender();return true;
            }
        });
        view.setOnTouchListener((v,e)->{pinch.onTouchEvent(e);drag.onTouchEvent(e);return true;});
        view.setContentDescription("Regional terrain. Drag to rotate and pinch to zoom.");
        AlertDialog dialog=new AlertDialog.Builder(app).setTitle("3D terrain · SRTM15+")
            .setView(view).setPositiveButton("Close",null).create();
        dialog.setOnDismissListener(d->view.onPause());dialog.show();
        dialog.getWindow().setLayout(-1,(int)(app.getResources().getDisplayMetrics().heightPixels*.82f));
    }
    public void onSurfaceCreated(GL10 gl,EGLConfig config){
        gl.glClearColor(.90f,.94f,.94f,1);gl.glEnable(GL10.GL_DEPTH_TEST);
        gl.glEnableClientState(GL10.GL_VERTEX_ARRAY);gl.glEnableClientState(GL10.GL_COLOR_ARRAY);
    }
    public void onSurfaceChanged(GL10 gl,int w,int h){
        gl.glViewport(0,0,w,h);gl.glMatrixMode(GL10.GL_PROJECTION);gl.glLoadIdentity();
        GLU.gluPerspective(gl,44,w/(float)Math.max(h,1),.05f,20);
    }
    public void onDrawFrame(GL10 gl){
        gl.glClear(GL10.GL_COLOR_BUFFER_BIT|GL10.GL_DEPTH_BUFFER_BIT);
        gl.glMatrixMode(GL10.GL_MODELVIEW);gl.glLoadIdentity();gl.glTranslatef(0,0,-distance);
        gl.glRotatef(tilt,1,0,0);gl.glRotatef(yaw,0,1,0);
        gl.glVertexPointer(3,GL10.GL_FLOAT,0,vertices);gl.glColorPointer(4,GL10.GL_FLOAT,0,colors);
        gl.glDrawElements(GL10.GL_TRIANGLES,triangles.limit(),GL10.GL_UNSIGNED_SHORT,triangles);
    }
}
