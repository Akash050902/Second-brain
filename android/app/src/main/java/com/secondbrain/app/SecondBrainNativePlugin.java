package com.secondbrain.app;

import android.app.Activity;
import android.content.Intent;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;

@CapacitorPlugin(name = "SecondBrainNative")
public class SecondBrainNativePlugin extends Plugin {

    @PluginMethod
    public void getPlatformInfo(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("platform", "android");
        ret.put("native", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void openInstagramSync(PluginCall call) {
        Intent intent = new Intent(getContext(), InstagramSyncActivity.class);
        startActivityForResult(call, intent, "onInstagramSyncResult");
    }

    @ActivityCallback
    private void onInstagramSyncResult(PluginCall call, ActivityResult result) {
        if (call == null) {
            return;
        }

        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            String diag = result.getData() != null
                ? result.getData().getStringExtra(InstagramSyncActivity.EXTRA_DIAG_MESSAGE)
                : null;
            JSObject cancelled = new JSObject();
            cancelled.put("cancelled", true);
            cancelled.put("discovered", 0);
            cancelled.put("posts", new JSArray());
            cancelled.put(
                "message",
                diag != null && !diag.isEmpty()
                    ? "Instagram sync cancelled (" + diag + ")."
                    : "Instagram sync cancelled."
            );
            call.resolve(cancelled);
            return;
        }

        Intent data = result.getData();
        String rawPostsJson = null;
        String filePath = data.getStringExtra(InstagramSyncActivity.EXTRA_POSTS_FILE);
        if (filePath != null && !filePath.trim().isEmpty()) {
            File file = new File(filePath);
            if (file.exists()) {
                try {
                    rawPostsJson = Files.readString(file.toPath(), StandardCharsets.UTF_8);
                } catch (Exception ignored) {
                    // fallback to inline extra if needed
                } finally {
                    //noinspection ResultOfMethodCallIgnored
                    file.delete();
                }
            }
        }

        if (rawPostsJson == null) {
            rawPostsJson = data.getStringExtra(InstagramSyncActivity.EXTRA_POSTS_JSON);
        }
        if (rawPostsJson == null || rawPostsJson.trim().isEmpty()) {
            rawPostsJson = "[]";
        }

        try {
            // Use JSArray(String) directly; JSArray.from(JSONArray) returns null on Android org.json
            JSArray jsPosts = new JSArray(rawPostsJson);
            String diag = data.getStringExtra(InstagramSyncActivity.EXTRA_DIAG_MESSAGE);
            JSObject ret = new JSObject();
            ret.put("cancelled", false);
            ret.put("discovered", jsPosts.length());
            ret.put("posts", jsPosts);
            if (jsPosts.length() == 0 && diag != null && !diag.isEmpty()) {
                ret.put("message", "Captured 0 saved item(s) (" + diag + ").");
            } else {
                ret.put("message", "Captured " + jsPosts.length() + " saved item(s) from Instagram.");
            }
            call.resolve(ret);
        } catch (Exception ex) {
            call.reject("Failed to parse captured Instagram posts: " + ex.getMessage());
        }
    }
}
