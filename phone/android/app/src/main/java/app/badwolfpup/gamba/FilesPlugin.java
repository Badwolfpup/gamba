package app.badwolfpup.gamba;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;

/** Writes a file whole or not at all: beside the old one first, then moved over it. Paths are within the app's own folder. */
@CapacitorPlugin(name = "Files")
public class FilesPlugin extends Plugin {

    @PluginMethod
    public void write(PluginCall call) {
        String path = call.getString("path"), text = call.getString("text");
        if (path == null || text == null) {
            call.reject("path eller text saknas");
            return;
        }
        try {
            File root = getContext().getFilesDir().getCanonicalFile(), file = new File(root, path).getCanonicalFile();
            if (!file.getPath().startsWith(root.getPath() + File.separator)) throw new IOException("Utanför appens mapp: " + path);
            File folder = file.getParentFile(), fresh = new File(file.getPath() + ".tmp");
            if (!folder.isDirectory() && !folder.mkdirs() && !folder.isDirectory()) throw new IOException("Kunde inte skapa " + folder);
            try (FileOutputStream out = new FileOutputStream(fresh)) {
                out.write(text.getBytes(StandardCharsets.UTF_8));
                out.getFD().sync();
            }
            if (!fresh.renameTo(file)) throw new IOException("Kunde inte spara " + path);
            call.resolve();
        } catch (IOException e) {
            call.reject(e.getMessage(), e);
        }
    }
}
