package dev.austai.updater

import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.SystemClock
import android.provider.Settings
import androidx.core.content.FileProvider
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.*
import com.facebook.react.uimanager.ViewManager
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.util.concurrent.Callable
import java.util.concurrent.Executors
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.atomic.AtomicBoolean
import javax.net.ssl.HttpsURLConnection

class UpdateFileProvider : FileProvider()

class AustUpdaterPackage : ReactPackage {
  override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> =
    listOf(AustUpdater(context))
  override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}

/** Downloads only newer self-updates from the HTTPS origin embedded in the signed Beta build. */
class AustUpdater(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  private val pending = AtomicBoolean()
  override fun getName() = "AustUpdater"

  @Suppress("DEPRECATION")
  private fun version(info: PackageInfo): Long =
    if (Build.VERSION.SDK_INT >= 28) info.longVersionCode else info.versionCode.toLong()

  @Suppress("DEPRECATION")
  private fun matchingApk(file: File, code: Int, installed: PackageInfo): Boolean {
    val flags = if (Build.VERSION.SDK_INT >= 28) PackageManager.GET_SIGNING_CERTIFICATES else PackageManager.GET_SIGNATURES
    val candidate = context.packageManager.getPackageArchiveInfo(file.path, flags) ?: return false
    val signers = if (Build.VERSION.SDK_INT >= 28) candidate.signingInfo?.apkContentsSigners else candidate.signatures
    val trusted = if (Build.VERSION.SDK_INT >= 28) installed.signingInfo?.apkContentsSigners else installed.signatures
    return candidate.packageName == installed.packageName && version(candidate) == code.toLong() &&
      !signers.isNullOrEmpty() && !trusted.isNullOrEmpty() && signers.toSet() == trusted.toSet()
  }

  private fun matches(file: File, size: Long, digest: String): Boolean {
    if (!file.isFile || file.length() != size) return false
    val sha = MessageDigest.getInstance("SHA-256")
    file.inputStream().use { input ->
      val buffer = ByteArray(65536)
      while (true) {
        val count = input.read(buffer)
        if (count < 0) break
        sha.update(buffer, 0, count)
      }
    }
    return sha.digest().joinToString("") { "%02x".format(it) } == digest
  }

  private fun reportProgress(code: Int, written: Long, size: Long, phase: String) {
    if (!context.hasActiveReactInstance()) return
    val progress = Arguments.createMap().apply {
      putInt("versionCode", code)
      putDouble("downloadedBytes", written.toDouble())
      putDouble("totalBytes", size.toDouble())
      putString("phase", phase)
    }
    context.emitDeviceEvent("AustUpdateProgress", progress)
  }

  private fun fetch(url: URL, part: File, first: Long, last: Long, size: Long, authorization: String,
                    progress: (Long) -> Unit) {
    val offset = first + part.length()
    if (offset > last) return
    val connection = url.openConnection() as HttpsURLConnection
    try {
      connection.instanceFollowRedirects = false
      connection.connectTimeout = 10_000
      connection.readTimeout = 20_000
      if (authorization.isNotEmpty()) connection.setRequestProperty("Authorization", authorization)
      connection.setRequestProperty("Accept-Encoding", "identity")
      connection.setRequestProperty("Range", "bytes=$offset-$last")
      check(connection.responseCode == 206 &&
        connection.getHeaderField("Content-Range") == "bytes $offset-$last/$size")
      connection.inputStream.use { input ->
        FileOutputStream(part, true).use { out ->
          val buffer = ByteArray(65536)
          var remaining = last - offset + 1
          while (remaining > 0) {
            val count = input.read(buffer, 0, minOf(remaining, buffer.size.toLong()).toInt())
            if (count < 0) throw IOException("Incomplete range")
            out.write(buffer, 0, count)
            remaining -= count
            progress(count.toLong())
          }
        }
      }
    } finally {
      connection.disconnect()
    }
  }

  // Each digest has its own partial files. Resume only at a verified range boundary.
  private fun download(url: URL, destination: File, size: Long, authorization: String, onProgress: (Long) -> Unit) {
    val count = if (size < 4_000_000) 1 else 4
    val parts = List(count) { File(destination.parentFile, "${url.path.substringAfterLast('/')}.part$it") }
    parts.forEachIndexed { i, part ->
      if (part.length() > size * (i + 1) / count - size * i / count) check(part.delete())
    }
    var written = parts.sumOf { it.length() }
    var next = 0L
    fun progress(delta: Long) = synchronized(parts) {
      written += delta
      val now = SystemClock.elapsedRealtime()
      if (written == size || now >= next) {
        onProgress(written)
        next = now + 200
      }
    }
    progress(0)
    val pool = Executors.newFixedThreadPool(count)
    try {
      val tasks = parts.mapIndexed { i, part -> Callable {
        for (attempt in 0..2) {
          try {
            fetch(url, part, size * i / count, size * (i + 1) / count - 1, size, authorization, ::progress)
            break
          } catch (e: IOException) {
            if (attempt == 2) throw e
            Thread.sleep(500L * (attempt + 1))
          }
        }
      } }
      pool.invokeAll(tasks).forEach { it.get() }
    } finally {
      pool.shutdownNow()
    }
    destination.outputStream().use { output ->
      parts.forEach { part -> part.inputStream().use { it.copyTo(output, 65536) } }
    }
    parts.forEach { it.delete() }
  }

  /** Open the installer only after the length, digest, version and signing identity are verified. */
  @Suppress("DEPRECATION", "DiscouragedApi")
  @ReactMethod
  fun install(code: Int, bytes: Double, digest: String, authorization: String, promise: Promise) {
    if (!pending.compareAndSet(false, true)) {
      promise.reject("UPDATE_BUSY", "更新正在进行。")
      return
    }
    Thread {
      var temporary: File? = null
      try {
        val resource = context.resources.getIdentifier("aust_update_origin", "string", context.packageName)
        check(resource != 0 && context.packageName == "dev.austai.campus")
        val origin = URL(context.getString(resource))
        check(origin.protocol == "https" && origin.path.isEmpty() && origin.userInfo == null && origin.query == null && origin.ref == null)
        val flags = if (Build.VERSION.SDK_INT >= 28) PackageManager.GET_SIGNING_CERTIFICATES else PackageManager.GET_SIGNATURES
        val installed = context.packageManager.getPackageInfo(context.packageName, flags)
        check(code > version(installed) && code <= 2_100_000_000)
        val size = bytes.toLong()
        check(bytes == size.toDouble() && size in 1..250_000_000 && digest.matches(Regex("[a-f0-9]{64}")))
        check(authorization.isEmpty() || authorization.matches(Regex("Basic [A-Za-z0-9+/=]{4,300}")))
        val folder = File(context.cacheDir, "aust-updates")
        check(folder.isDirectory || folder.mkdirs())
        val file = File(folder, "qingtu-$code-$digest.apk")
        val cached = matches(file, size, digest)
        val candidate = if (cached) file else {
          temporary = File.createTempFile("update-", ".apk", folder)
          reportProgress(code, 0, size, "downloading")
          download(URL(origin, "/updates/beta/${file.name}"), temporary, size, authorization) { written ->
            reportProgress(code, written, size, "downloading")
          }
          temporary
        }
        reportProgress(code, size, size, "verifying")
        check((cached || matches(candidate, size, digest)) && matchingApk(candidate, code, installed))
        if (!cached) check(candidate.renameTo(file))
        folder.listFiles()?.filter { it != file && it.isFile }?.forEach { it.delete() }
        UiThreadUtil.runOnUiThread {
          try {
            val activity = context.currentActivity ?: error("Activity unavailable")
            if (Build.VERSION.SDK_INT >= 26 && !context.packageManager.canRequestPackageInstalls()) {
              activity.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}")))
              promise.resolve("PERMISSION")
            } else {
              val uri = FileProvider.getUriForFile(context, "${context.packageName}.updates", file)
              activity.startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
              promise.resolve("INSTALLER")
            }
          } catch (_: Exception) {
            promise.reject("UPDATE_FAILED", "无法打开系统安装界面。")
          } finally {
            pending.set(false)
          }
        }
      } catch (_: Exception) {
        pending.set(false)
        promise.reject("UPDATE_FAILED", "下载或校验更新失败，请稍后重试。")
      } finally {
        temporary?.delete()
      }
    }.start()
  }

  @ReactMethod
  fun canInstall(promise: Promise) {
    promise.resolve(Build.VERSION.SDK_INT < 26 || context.packageManager.canRequestPackageInstalls())
  }
}
