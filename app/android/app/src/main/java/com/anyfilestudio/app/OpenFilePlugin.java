package com.anyfilestudio.app;

import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import android.util.Base64;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;

/**
 * Hands files that were opened with / shared to the app over to the web layer.
 * Reads them through the ContentResolver (no storage permission needed).
 */
@CapacitorPlugin(name = "OpenFile")
public class OpenFilePlugin extends Plugin {
    private static final long MAX_BYTES = 400L * 1024 * 1024;
    private JSArray pending = new JSArray();
    private boolean jsAsked = false;

    @Override
    public void load() {
        handle(getActivity().getIntent(), false);
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        handle(intent, true);
    }

    @PluginMethod
    public void getPending(PluginCall call) {
        synchronized (this) {
            JSObject ret = new JSObject();
            ret.put("files", pending);
            pending = new JSArray();
            jsAsked = true;
            call.resolve(ret);
        }
    }

    private void handle(Intent intent, boolean live) {
        if (intent == null || intent.getAction() == null) return;
        final List<Uri> uris = new ArrayList<>();
        String action = intent.getAction();
        if (Intent.ACTION_VIEW.equals(action) && intent.getData() != null) {
            uris.add(intent.getData());
        } else if (Intent.ACTION_SEND.equals(action)) {
            Uri u = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if (u != null) uris.add(u);
        } else if (Intent.ACTION_SEND_MULTIPLE.equals(action)) {
            ArrayList<Uri> list = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (list != null) uris.addAll(list);
        }
        if (uris.isEmpty()) return;
        intent.setAction(null); // don't handle the same intent twice (e.g. after rotation)
        new Thread(() -> {
            JSArray files = new JSArray();
            for (Uri u : uris) {
                JSObject f = read(u);
                if (f != null) files.put(f);
            }
            if (files.length() == 0) return;
            synchronized (this) {
                if (live || jsAsked) {
                    JSObject ev = new JSObject();
                    ev.put("files", files);
                    notifyListeners("filesOpened", ev, true);
                } else {
                    for (int i = 0; i < files.length(); i++) pending.put(files.opt(i));
                }
            }
        }).start();
    }

    private JSObject read(Uri uri) {
        ContentResolver cr = getContext().getContentResolver();
        String name = "file";
        long size = -1;
        try (Cursor c = cr.query(uri, null, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                int n = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                int s = c.getColumnIndex(OpenableColumns.SIZE);
                if (n >= 0 && !c.isNull(n)) name = c.getString(n);
                if (s >= 0 && !c.isNull(s)) size = c.getLong(s);
            }
        } catch (Exception ignored) {
            if (uri.getLastPathSegment() != null) name = uri.getLastPathSegment();
        }
        if (size > MAX_BYTES) return null;
        try (InputStream in = cr.openInputStream(uri)) {
            if (in == null) return null;
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[1 << 16];
            int r;
            long total = 0;
            while ((r = in.read(buf)) > 0) {
                total += r;
                if (total > MAX_BYTES) return null;
                out.write(buf, 0, r);
            }
            JSObject f = new JSObject();
            f.put("name", name);
            f.put("mime", cr.getType(uri));
            f.put("data", Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP));
            return f;
        } catch (Exception e) {
            return null;
        }
    }
}
