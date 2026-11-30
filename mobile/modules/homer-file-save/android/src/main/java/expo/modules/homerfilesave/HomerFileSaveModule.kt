package expo.modules.homerfilesave

import android.app.Activity
import android.content.ContentResolver
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.DocumentsContract
import android.provider.MediaStore
import android.webkit.MimeTypeMap
import androidx.annotation.RequiresApi
import expo.modules.kotlin.activityresult.AppContextActivityResultContract
import expo.modules.kotlin.activityresult.AppContextActivityResultLauncher
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

class HomerFileSaveModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("HomerFileSave")

    lateinit var picker: AppContextActivityResultLauncher<Pair<String, String>, Pair<Boolean, Uri?>>
    RegisterActivityContracts {
      picker = registerForActivityResult(CreateDocument())
    }

    AsyncFunction("save") Coroutine { source: String, mime: String ->
      val url = Uri.parse(source)
      require(url.scheme == "file")
      val file = File(requireNotNull(url.path))
      check(file.isFile)
      val resolver = requireNotNull(appContext.reactContext).contentResolver
      val fileMime = saveMimeType(mime) {
        MimeTypeMap.getSingleton().getMimeTypeFromExtension(file.extension.lowercase())
      }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        withContext(Dispatchers.IO) { saveToDownloads(resolver, file, fileMime) }
        "downloads"
      } else {
        val (confirmed, uri) = picker.launch(file.name to fileMime)
        if (!confirmed) {
          "cancelled"
        } else {
          val destination = checkNotNull(uri)
          withContext(Dispatchers.IO) {
            try {
              copyFile(resolver, file, destination)
            } catch (error: Exception) {
              runCatching { DocumentsContract.deleteDocument(resolver, destination) }
              throw error
            }
          }
          "saved"
        }
      }
    }
  }

  @RequiresApi(Build.VERSION_CODES.Q)
  private fun saveToDownloads(resolver: ContentResolver, file: File, mime: String) {
    val values = ContentValues().apply {
      put(MediaStore.MediaColumns.DISPLAY_NAME, file.name)
      put(MediaStore.MediaColumns.MIME_TYPE, mime)
      put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
      put(MediaStore.MediaColumns.IS_PENDING, 1)
    }
    val collection = MediaStore.Downloads.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
    val uri = checkNotNull(resolver.insert(collection, values))
    try {
      copyFile(resolver, file, uri)
      val published = ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }
      check(resolver.update(uri, published, null, null) == 1)
    } catch (error: Exception) {
      runCatching { resolver.delete(uri, null, null) }
      throw error
    }
  }

  private fun copyFile(resolver: ContentResolver, file: File, destination: Uri) {
    file.inputStream().use { input ->
      checkNotNull(resolver.openOutputStream(destination, "w")).use { output ->
        input.copyTo(output)
      }
    }
  }
}

private class CreateDocument : AppContextActivityResultContract<Pair<String, String>, Pair<Boolean, Uri?>> {
  override fun createIntent(context: Context, input: Pair<String, String>) =
    Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
      addCategory(Intent.CATEGORY_OPENABLE)
      type = input.second
      putExtra(Intent.EXTRA_TITLE, input.first)
    }

  override fun parseResult(input: Pair<String, String>, resultCode: Int, intent: Intent?) =
    (resultCode == Activity.RESULT_OK) to intent?.data
}

internal fun saveMimeType(mime: String, fromExtension: () -> String?): String =
  if (mime.isBlank() || mime.equals("application/octet-stream", ignoreCase = true)) {
    fromExtension() ?: "application/octet-stream"
  } else {
    mime
  }
