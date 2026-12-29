package com.example.checklist

import android.content.Context
import androidx.work.*
import org.json.JSONException
import java.io.IOException
import java.util.concurrent.TimeUnit

/**
 * Sends changes made offline once there is a connection again, even if the app has been closed. It only hands the
 * stored copy to the server; the app picks up the merged result the next time it is opened.
 */
class SyncWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
    override fun doWork(): Result {
        val prefs = applicationContext.getSharedPreferences("checklist", Context.MODE_PRIVATE)
        val token = prefs.getString("token", null) ?: return Result.success()
        if (!prefs.getBoolean("dirty", false)) return Result.success()
        val sent = prefs.getString("doc", null) ?: return Result.success()
        return try {
            Api(prefs.getString("server", "") ?: "").sync(token, org.json.JSONArray(sent))
            if (prefs.getString("doc", null) == sent) prefs.edit().putBoolean("dirty", false).apply()
            Result.success()
        } catch (e: ApiException) {
            if (e.code == 401) Result.success() else Result.retry()   // signed out: the changes stay on the phone
        } catch (e: IOException) {
            Result.retry()
        } catch (e: JSONException) {
            Result.retry()
        } catch (e: IllegalArgumentException) {
            Result.success()
        }
    }

    companion object {
        fun schedule(context: Context) {
            val work = OneTimeWorkRequestBuilder<SyncWorker>()
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
                .build()
            WorkManager.getInstance(context).enqueueUniqueWork("sync", ExistingWorkPolicy.REPLACE, work)
        }
    }
}
