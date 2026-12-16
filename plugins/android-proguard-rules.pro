# R8 is on by default for release builds since Expo SDK 58, and AGP 9 no longer keeps a class's
# no-argument constructor unless the rule names it. Room 2.6.1 (pulled in by WorkManager through
# expo-background-task) ships a rule that doesn't, so WorkDatabase_Impl can't be created and the
# app crashes at launch. Remove once Room's own rule includes `void <init>();`.
-keep class * extends androidx.room.RoomDatabase { void <init>(); }

# Everything below is only needed by the Detox test APK, which runs inside the app's process and
# uses the app's copies of these classes. Detox's own rules (proguard-rules-app.pro) miss them.
# Applied to every release build so that E2E tests run the same shrunk code we ship.
# Don't widen this to `androidx.**`: that would hide missing-rule crashes like the Room one above.
-keep class com.kblcuk.kopiika.BuildConfig { *; }
-keep class kotlin.** { *; }
-keep class kotlinx.coroutines.** { *; }
-keep class com.facebook.react.interfaces.** { *; }
-keep class androidx.activity.ComponentActivity { *; }
-keep class androidx.activity.OnBackPressed* { *; }
-keep class androidx.appcompat.widget.AppCompatSeekBar { *; }
-keep class androidx.drawerlayout.widget.** { *; }
-keep class androidx.lifecycle.Lifecycle { *; }
-keep class androidx.lifecycle.Lifecycle$* { *; }
-keep class androidx.recyclerview.widget.RecyclerView { *; }
-keep class androidx.recyclerview.widget.RecyclerView$* { *; }
-keep class androidx.viewpager.widget.** { *; }
-keep class com.google.android.material.button.MaterialButton { *; }
-keep class com.google.android.material.navigation.NavigationView { *; }
