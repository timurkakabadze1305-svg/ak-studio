# >>> atlas-r8-keep: классы, которые создаются отражением (по имени), в полном режиме R8
# Room (внутри WorkManager): правило библиотеки room-runtime 2.6.1 сохраняет класс, но не конструктор без параметров —
# релиз падал при запуске: NoSuchMethodException: androidx.work.impl.WorkDatabase_Impl.<init> []
-keep class * extends androidx.room.RoomDatabase { <init>(); }
# WorkManager создаёт задачи и объединители входных данных по имени из своей базы
-keep class * extends androidx.work.ListenableWorker { public <init>(android.content.Context, androidx.work.WorkerParameters); }
-keep class * extends androidx.work.InputMerger { <init>(); }
# androidx.startup и Firebase берут имена классов из манифеста
-keep class * implements androidx.startup.Initializer { <init>(); }
-keep class * implements com.google.firebase.components.ComponentRegistrar { <init>(); }
# фоновые задачи Expo запоминают имя исполнителя между запусками и создают его отражением
-keep class * implements expo.modules.interfaces.taskManager.TaskConsumerInterface { <init>(android.content.Context, expo.modules.interfaces.taskManager.TaskManagerUtilsInterface); }
# <<< atlas-r8-keep
