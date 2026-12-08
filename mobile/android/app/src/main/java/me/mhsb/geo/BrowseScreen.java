package me.mhsb.geo;

import android.app.AlertDialog;
import android.view.View;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ListView;
import android.widget.ScrollView;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.TreeSet;
import org.json.JSONArray;
import org.json.JSONObject;

/** The browse tab: searches the places, shows one on the map, and opens its details and cards. */
final class BrowseScreen {
    private static final Background catalogIO = new Background("places");
    private final StudyActivity app;
    private final AtlasView map;
    String query = "";
    private String browseKind = "", selectedPlace = "";
    List<PlaceCache.PlaceName> placeNames;
    private ArrayAdapter<PlaceCache.PlaceName> placeResults;
    private JSONObject browsePlace;
    boolean relief;
    private boolean downloadingPlaces;

    BrowseScreen(StudyActivity app, AtlasView map) {
        this.app = app;
        this.map = map;
    }

    void downloadPlaces(boolean force) {
        if (app.db.onDevice() || downloadingPlaces) return;
        downloadingPlaces = true;
        StudySignIn identity = app.db.signIn;
        String day = app.study.stats.optString("studyDay");
        int count = app.study.stats.optInt("places", -1);
        catalogIO.execute(() -> {
            try (PhoneStore store = new PhoneStore(app.getApplicationContext())) {
                store.signIn = identity;
                JSONObject previous = store.state("catalogSync");
                if (!force && day.equals(previous.optString("day")) && count == previous.optInt("places", -2)) return;
                store.places.sync();
                store.save("catalogSync", StudyActivity.obj("day", day, "places", count));
                app.ui(() -> {
                    placeNames = null;
                    if (app.showing("browse")) {
                        loadPlaceNames();
                        app.message("Places saved on this phone");
                    }
                });
            } catch (Exception e) {
                app.ui(() -> { if (app.showing("browse")) app.message("Could not download places. Tap Sync places to retry."); });
            } finally {
                app.ui(() -> downloadingPlaces = false);
            }
        });
    }
    private void regionalTerrain() {
        double[] view=map.viewport();
        if(view[2]>150) {app.message("Select a place or zoom in to see regional terrain.");return;}
        RegionalTerrain[] model=new RegionalTerrain[1];
        app.work(()->model[0]=RegionalTerrain.load(app.getAssets(),view[0],view[1],view[2]),()->model[0].show(app));
    }
    private void placeDetails(String id) {
        if(id.isEmpty()) return;
        String placeId=android.net.Uri.encode(id);
        app.request("places/"+placeId,"GET",null,place->app.request("cards?placeId="+placeId,"GET",null,response->{
            JSONArray cards=response.optJSONArray("items");
            LinearLayout content=app.column();
            content.setPadding(app.dp(16),app.dp(8),app.dp(16),0);
            String info=android.text.Html.fromHtml(place.optString("info"),android.text.Html.FROM_HTML_MODE_LEGACY).toString();
            Labels labels=Labels.of(app);
            content.addView(app.label(place.optString("region")+" · "+labels.kindOne(place.optString("kind")),15,false));
            if(!info.isEmpty()) content.addView(app.label(info,16,false));
            JSONArray aliases=place.optJSONArray("aliases");
            if(aliases!=null && aliases.length()>0) {
                List<String> names=new ArrayList<>();
                for(int i=0;i<aliases.length();i++) names.add(aliases.optString(i));
                content.addView(app.label("Also accepts "+android.text.TextUtils.join(", ",names),15,false));
            }
            ScrollView holder=new ScrollView(app);holder.addView(content);
            AlertDialog dialog=new AlertDialog.Builder(app).setTitle(place.optString("name"))
                .setView(holder).setNegativeButton("Close",null).create();
            String[] states={"New","Learning","Review","Relearning"};
            for(int i=0;i<cards.length();i++) {
                JSONObject c=cards.optJSONObject(i);
                boolean paused=c.optBoolean("suspended");
                String state=states[Math.max(0,Math.min(3,c.optInt("state")))];
                content.addView(app.label(labels.mode(c.optString("mode"))+" · "+(paused?"Paused":state),16,true));
                if(!c.isNull("dueDay")) content.addView(app.label(c.optString("dueDay"),14,false));
                app.button(content,paused?"Resume card":"Pause card",()->{
                    dialog.dismiss();
                    app.request("cards/"+android.net.Uri.encode(c.optString("id")),"PATCH",StudyActivity.obj("suspended",!paused),r->placeDetails(id));
                });
            }
            content.addView(app.label(place.optString("source"),14,false));dialog.show();
        }));
    }

    void open() {
        app.resetPanel();
        map.onTap = (longitude, latitude) -> map.pointAt(longitude, latitude);
        map.setPins(new JSONArray());
        app.geometry(null, null, AtlasView.GREEN);
        if (browsePlace == null) map.frame(null, null);
        else {
            app.geometry(browsePlace.optJSONObject("geometry"), browsePlace.optJSONArray("center"), AtlasView.GREEN);
            map.fitPlace(browsePlace.optJSONArray("center"));
        }
        LinearLayout tools = app.row();
        app.panel.addView(tools);
        EditText search = app.field("Search places");
        search.setHint("Search places");
        search.setSingleLine(true);
        search.setText(query);
        tools.addView(search, app.weight());
        if (!app.db.onDevice()) app.button(tools, "Sync places", () -> {
            app.keyboardOff();
            app.message("Downloading places…");
            downloadPlaces(true);
        });
        LinearLayout filters=app.row();
        app.panel.addView(filters);
        Labels labels=Labels.of(app);
        Button typeFilter=app.button(filters,browseKind.isEmpty()?"All types":labels.kindMany(browseKind),()->{
            // The types the saved places have, in the shared order, then any the table does not name.
            TreeSet<String> types = new TreeSet<>();
            if (placeNames != null) for (var place : placeNames) types.add(place.kind());
            List<String> kinds = new ArrayList<>();
            for (String kind : labels.kinds) if (types.remove(kind)) kinds.add(kind);
            kinds.addAll(types);
            List<String> names = new ArrayList<>();
            names.add("All types");
            for (String kind : kinds) names.add(labels.kindMany(kind));
            new AlertDialog.Builder(app).setTitle("Place type").setItems(names.toArray(new String[0]),(dialog,i)->{
                browseKind=i==0?"":kinds.get(i-1); selectedPlace=""; browsePlace=null; open();
            }).show();
        });
        typeFilter.setLayoutParams(app.weight());
        typeFilter.setSingleLine();
        typeFilter.setEllipsize(android.text.TextUtils.TruncateAt.END);
        Button terrain=app.button(filters,"Terrain",()->{});
        Button surface=app.button(app.panel,"3D terrain",this::regionalTerrain);
        surface.setVisibility(relief?View.VISIBLE:View.GONE);
        terrain.setText(relief?"Hide terrain":"Terrain");
        terrain.setOnClickListener(v->{ if(!app.isWorking()) {
            relief=!relief; map.setRelief(relief); terrain.setText(relief?"Hide terrain":"Terrain");
            surface.setVisibility(relief?View.VISIBLE:View.GONE);
        }});
        Button details=app.button(app.panel,"Details and cards",()->placeDetails(selectedPlace));
        details.setVisibility(selectedPlace.isEmpty()?View.GONE:View.VISIBLE);
        ListView list = new ListView(app);
        app.addPanelList(list);
        placeResults = new ArrayAdapter<>(app, android.R.layout.simple_list_item_1);
        list.setAdapter(placeResults);
        list.setOnItemClickListener((parent, v, pos, id) -> {
            if (app.isWorking()) return;
            PlaceCache.PlaceName item = placeResults.getItem(pos);
            app.keyboardOff();
            map.clearLabel();
            app.work(() -> {
                JSONObject place = app.db.place(item.id());
                app.ui(() -> {
                    browsePlace = place;
                    selectedPlace = item.id();
                    details.setVisibility(View.VISIBLE);
                    app.geometry(place.optJSONObject("geometry"), place.optJSONArray("center"), AtlasView.GREEN);
                    map.fitPlace(place.optJSONArray("center"));
                });
            }, () -> app.message(item.name()));
        });
        search.addTextChangedListener(new android.text.TextWatcher() {
            public void beforeTextChanged(CharSequence s, int start, int count, int after) {}
            public void afterTextChanged(android.text.Editable s) {
                query = s.toString();
                filterPlaces();
            }
            public void onTextChanged(CharSequence s, int start, int before, int count) {}
        });
        if (placeNames == null) loadPlaceNames();
        else filterPlaces();
    }

    private void loadPlaceNames() {
        StudyActivity.io.execute(() -> {
            var names = app.db.placeNames();
            app.ui(() -> {
                placeNames = names;
                if (app.showing("browse")) filterPlaces();
            });
        });
    }

    private void filterPlaces() {
        if (placeNames == null || placeResults == null) return;
        String needle = query.trim().toLowerCase(Locale.ROOT);
        placeResults.setNotifyOnChange(false);
        placeResults.clear();
        for (var item : placeNames) {
            if ((browseKind.isEmpty() || browseKind.equals(item.kind())) && item.searchName().contains(needle))
                placeResults.add(item);
        }
        placeResults.notifyDataSetChanged();
    }
}
