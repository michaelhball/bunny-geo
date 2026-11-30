package me.mhsb.geo;

import android.app.AlertDialog;
import android.view.inputmethod.EditorInfo;
import android.widget.EditText;
import java.util.*;
import org.json.*;

final class ContinentScreen {
    private final StudyActivity app;
    private final AtlasView map;
    private JSONArray regions, remaining;
    private JSONObject progress;
    private final Map<String,JSONObject> roster=new LinkedHashMap<>();
    private Set<String> solved=new HashSet<>();
    private String region="americas", selected="", draft="";
    private EditText answer;
    private static final Map<String,int[]> FRAMES=new HashMap<>();
    static {
        FRAMES.put("americas",new int[]{-169,-56,-12,84});
        FRAMES.put("europe",new int[]{-25,34,55,72});
        FRAMES.put("africa",new int[]{-26,-36,64,38});
        FRAMES.put("asia",new int[]{25,-12,146,56});
        FRAMES.put("pacific",new int[]{110,-49,227,29});
    }

    ContinentScreen(StudyActivity app,AtlasView map) {this.app=app;this.map=map;}
    void open() {
        loadRegion();
    }
    private String route() {return "continent-game/"+region;}
    private void loadRegion() {
        app.retry("Countries by continent",this::loadRegion);
        map.clearGame();
        String requested = region;
        record Loaded(JSONObject response, List<AtlasView.Country> shapes) {}
        Loaded[] loaded = new Loaded[1];
        app.work(() -> {
            JSONObject response = app.readRound(requested);
            JSONArray countries = response.getJSONObject("game").getJSONArray("countries");
            loaded[0] = new Loaded(response, AtlasView.prepareCountries(countries));
        }, () -> {
            if (!app.showing("games")) return;
            JSONObject response = loaded[0].response();
            regions = response.optJSONArray("regions");
            region = response.optJSONObject("region").optString("id");
            JSONObject data = response.optJSONObject("game");
            JSONArray countries = data.optJSONArray("countries");
            map.setCountries(loaded[0].shapes());
            roster.clear();
            for(int i=0;i<countries.length();i++) {
                JSONObject p=countries.optJSONObject(i); roster.put(p.optString("id"),p);
            }
            selected=""; draft=""; remaining=null;
            int[] frame=FRAMES.get(region);
            if(frame!=null) map.fitGameRegion(frame);
            update(data);
        });
    }
    private void update(JSONObject data) {
        progress=data; solved=new HashSet<>();
        JSONArray entries=data.optJSONArray("solved");
        for(int i=0;i<entries.length();i++) solved.add(entries.optJSONObject(i).optString("id"));
        render();
    }
    private void choose(String id,boolean focus) {
        if(id==null || solved.contains(id)) return;
        selected=id; draft="";
        if(focus) map.centerOn(roster.get(id).optJSONArray("center"));
        render();
        if(remaining!=null) {
            for(int i=0;i<remaining.length();i++) {
                JSONObject p=remaining.optJSONObject(i);
                if(id.equals(p.optString("id"))) app.message(p.optString("name"));
            }
        }
    }
    private void regionMenu() {
        String[] titles=new String[regions.length()];
        for(int i=0;i<titles.length;i++) titles[i]=regions.optJSONObject(i).optString("name");
        new AlertDialog.Builder(app).setTitle("Region").setItems(titles,(d,i)->{
            region=regions.optJSONObject(i).optString("id");loadRegion();
        }).show();
    }
    private void render() {
        app.resetPanel(); app.message(""); answer=null;
        map.gameProgress(solved,selected);
        map.onTap=(x,y)->{if(!app.isWorking()) choose(map.pickCountry(x,y),false);};
        String title=region;
        for(int i=0;i<regions.length();i++) {
            JSONObject r=regions.optJSONObject(i);
            if(region.equals(r.optString("id"))) title=r.optString("name");
        }
        app.panel.addView(app.label("Countries by continent",22,true));
        app.button(app.panel,title+" · "+solved.size()+" of "+progress.optInt("total")+" named",this::regionMenu);
        android.widget.TextView key=app.label("●  To name     ●  Selected     ●  Named",13,false);
        android.text.SpannableString swatches=new android.text.SpannableString(key.getText());
        int[] colors={0xff175c69,0xff945d11,0xff58744d};
        int index=0;
        for(int color:colors) {
            index=swatches.toString().indexOf("●",index);
            swatches.setSpan(new android.text.style.ForegroundColorSpan(color),index,index+1,0);
            index++;
        }
        key.setText(swatches);
        app.panel.addView(key);
        if(progress.optBoolean("complete")) app.panel.addView(app.label("Region complete",20,true));
        else if(remaining==null) {
            if(selected.isEmpty()) app.panel.addView(app.label("Tap teal land or an island circle.",16,false));
            else {
                app.panel.addView(app.label("Name the highlighted place",18,true));
                answer=app.field("Place name");answer.setText(draft);
                answer.setImeOptions(EditorInfo.IME_ACTION_DONE | EditorInfo.IME_FLAG_NO_EXTRACT_UI);
                answer.setOnEditorActionListener((v,action,event)->{if(!app.isWorking()) submit();return true;});
                app.panel.addView(answer);app.primary(app.button(app.panel,"Check answer",this::submit));
            }
            app.button(app.panel,"Find a gap",()->{
                List<String> gaps=new ArrayList<>(roster.keySet());gaps.removeAll(solved);
                if(gaps.size()>1) gaps.remove(selected);
                if(!gaps.isEmpty()) choose(gaps.get(new Random().nextInt(gaps.size())),true);
            });
        }
        if(!progress.optBoolean("complete")) app.button(app.panel,remaining==null?"Reveal remaining":"Hide answers",()->{
            if(remaining!=null){remaining=null;selected="";render();return;}
            app.request(route()+"/remaining","GET",null,r->{selected="";draft="";remaining=r.optJSONArray("remaining");update(r);});
        });
        app.button(app.panel,"Restart",()->new AlertDialog.Builder(app).setMessage("Restart this region and clear its named places?")
            .setNegativeButton("Cancel",null).setPositiveButton("Restart",(d,w)->app.request(route()+"/restart","POST",
                StudyActivity.obj("round",progress.optString("round")),r->{remaining=null;selected="";draft="";update(r);})).show());
        JSONArray list=remaining==null ? progress.optJSONArray("solved") : remaining;
        for(int i=0;i<list.length();i++) {
            JSONObject p=list.optJSONObject(i);
            if(remaining==null) app.panel.addView(app.label(p.optString("name"),16,false));
            else app.button(app.panel,p.optString("name"),()->choose(p.optString("id"),true));
        }
    }
    private void submit() {
        draft=answer.getText().toString().trim();
        if(draft.isEmpty()) {answer.setError("Enter a place name.");return;}
        app.keyboardOff();
        app.request(route()+"/answer","POST",StudyActivity.obj("round",progress.optString("round"),"countryId",selected,"text",draft),r->{
            boolean correct=r.optBoolean("correct");
            if(correct){selected="";draft="";}
            update(r);
            if(!correct) app.message(r.optBoolean("spellingHint")?"Check the spelling.":"Try another name.");
        });
    }
}
