package dev.austai.cpdaily

import android.Manifest
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.LifecycleEventListener
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.UiThreadUtil
import com.facebook.react.uimanager.ViewManager

private const val CPDAILY_PACKAGE = "com.wisedu.cpdaily"
private const val CPDAILY_LEAVE_URL = "https://aust.campusphere.net/wec-counselor-leave-apps/leave/home/index.html"

class AustCpdailyPackage : ReactPackage {
  override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> =
    listOf(AustCpdailyModule(context))

  override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> =
    emptyList()
}

class AustCpdailyModule(private val context: ReactApplicationContext) :
  ReactContextBaseJavaModule(context), LifecycleEventListener {
  private val handler = Handler(Looper.getMainLooper())
  private var cancelFix: (() -> Unit)? = null

  init {
    context.addLifecycleEventListener(this)
  }

  override fun getName() = "AustCpdaily"

  override fun onHostResume() = Unit
  override fun onHostPause() = cancelLocation()
  override fun onHostDestroy() = cancelLocation()

  override fun invalidate() {
    context.removeLifecycleEventListener(this)
    cancelLocation()
    super.invalidate()
  }

  @ReactMethod
  fun cancelLocation() {
    UiThreadUtil.runOnUiThread { cancelFix?.invoke() }
  }

  /** Check the system switch without requesting a location or starting a listener. */
  @ReactMethod
  fun isGpsEnabled(promise: Promise) {
    val manager = context.getSystemService(LocationManager::class.java)
    try {
      promise.resolve(manager?.isProviderEnabled(LocationManager.GPS_PROVIDER) == true)
    } catch (_: SecurityException) {
      promise.reject("LOCATION_PERMISSION", "Unable to check location settings")
    }
  }

  /** Wait for a fresh, precise fix from the Android GPS provider. */
  @Suppress("DEPRECATION")
  @ReactMethod
  fun currentLocation(promise: Promise) {
    UiThreadUtil.runOnUiThread {
      if (cancelFix != null) {
        promise.reject("LOCATION_BUSY", "Location request already active")
        return@runOnUiThread
      }
      if (context.currentActivity == null ||
          context.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
        promise.reject("LOCATION_PERMISSION", "Precise foreground location is required")
        return@runOnUiThread
      }
      val manager = context.getSystemService(LocationManager::class.java)
      if (manager == null || !manager.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
        promise.reject("LOCATION_DISABLED", "GPS provider unavailable")
        return@runOnUiThread
      }

      val started = SystemClock.elapsedRealtimeNanos()
      lateinit var listener: LocationListener
      lateinit var timeout: Runnable
      var waiting = true
      fun stop(): Boolean {
        if (!waiting) return false
        waiting = false
        cancelFix = null
        handler.removeCallbacks(timeout)
        try {
          manager.removeUpdates(listener)
        } catch (_: SecurityException) {
          // Location permission can be revoked while a request is active.
        }
        return true
      }
      fun fail(code: String) {
        if (stop()) promise.reject(code, "Could not obtain a fresh precise location")
      }
      listener = object : LocationListener {
        override fun onLocationChanged(fix: Location) {
          if (fix.elapsedRealtimeNanos < started) return
          if (fix.isFromMockProvider) {
            fail("LOCATION_MOCKED")
            return
          }
          if (!fix.hasAccuracy() || !fix.accuracy.isFinite() || fix.accuracy <= 0 || fix.accuracy > 50) return
          if (!stop()) return
          promise.resolve(Arguments.createMap().apply {
            putDouble("longitude", fix.longitude)
            putDouble("latitude", fix.latitude)
            putDouble("accuracyMeters", fix.accuracy.toDouble())
            putDouble("timestamp", fix.time.toDouble())
          })
        }
        override fun onProviderDisabled(provider: String) = fail("LOCATION_DISABLED")
        override fun onProviderEnabled(provider: String) = Unit
        override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) = Unit
      }
      timeout = Runnable { fail("LOCATION_TIMEOUT") }
      cancelFix = { fail("LOCATION_CANCELLED") }
      try {
        manager.requestLocationUpdates(LocationManager.GPS_PROVIDER, 0L, 0f, listener, Looper.getMainLooper())
        handler.postDelayed(timeout, 20_000)
      } catch (_: SecurityException) {
        fail("LOCATION_PERMISSION")
      } catch (_: IllegalArgumentException) {
        fail("LOCATION_DISABLED")
      }
    }
  }

  @ReactMethod
  fun open(promise: Promise) = launch(promise) { activity ->
    activity.packageManager.getLaunchIntentForPackage(CPDAILY_PACKAGE)
  }

  @ReactMethod
  fun openLeave(promise: Promise) = launch(promise) { officialPage(CPDAILY_LEAVE_URL) }

  @ReactMethod
  fun openCheckin(channel: String, promise: Promise) = launch(promise) {
    val path = when (channel) {
      "sign" -> "/wec-counselor-sign-apps/stu/mobile/index.html"
      "attendance" -> "/wec-counselor-attendance-apps/student/mobileStudent/index.html"
      "dorm" -> "/wec-counselor-dorm-apps/student/index.html"
      else -> return@launch null
    }
    officialPage("https://aust.campusphere.net$path")
  }

  private fun officialPage(url: String) =
    Intent(Intent.ACTION_VIEW, Uri.parse(url))
      .addCategory(Intent.CATEGORY_BROWSABLE)
      .setPackage(CPDAILY_PACKAGE)

  private fun launch(promise: Promise, intentFor: (Activity) -> Intent?) {
    UiThreadUtil.runOnUiThread {
      val activity = context.currentActivity
      if (activity == null) {
        promise.resolve(false)
        return@runOnUiThread
      }
      try {
        val intent = intentFor(activity)
        if (intent == null) {
          promise.resolve(false)
          return@runOnUiThread
        }
        activity.startActivity(intent)
        promise.resolve(true)
      } catch (_: ActivityNotFoundException) {
        promise.resolve(false)
      } catch (_: SecurityException) {
        promise.resolve(false)
      }
    }
  }
}
