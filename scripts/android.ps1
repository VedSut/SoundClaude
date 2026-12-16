$ErrorActionPreference = 'Stop'
if (!$env:ANDROID_HOME) { $env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk" }
if (!$env:NDK_HOME) { $env:NDK_HOME = "$env:ANDROID_HOME\ndk\27.2.12479018" }
if (!$env:JAVA_HOME) {
    $jdk = Get-ChildItem "$HOME\.jdks\*" -Directory -ErrorAction SilentlyContinue |
        Where-Object Name -Like 'temurin-21*' | Select-Object -First 1
    if ($jdk) { $env:JAVA_HOME = $jdk.FullName }
    else { $env:JAVA_HOME = "$env:ProgramFiles\Android\Android Studio\jbr" }
}
$env:Path = "$HOME\.cargo\bin;$env:JAVA_HOME\bin;$env:ANDROID_HOME\platform-tools;$env:Path"
foreach ($file in @("$env:JAVA_HOME\bin\java.exe", "$env:NDK_HOME\source.properties", "$env:ANDROID_HOME\platform-tools\adb.exe")) {
    if (!(Test-Path -LiteralPath $file)) { throw "Missing Android prerequisite: $file" }
}
Set-Location "$PSScriptRoot\.."
if ($args[0] -in @("build", "dev", "open")) {
    $activity = "src-tauri/gen/android/app/src/main/java/app/soundclaude/mobile/MainActivity.kt"
    if (!(Test-Path $activity)) { throw "Run npm run android -- init --ci --skip-targets-install" }
    Copy-Item scripts/android/*.kt (Split-Path $activity)
    $manifest = "src-tauri/gen/android/app/src/main/AndroidManifest.xml"
    [xml]$xml = Get-Content $manifest -Raw
    $ns = "http://schemas.android.com/apk/res/android"
    foreach ($permission in "FOREGROUND_SERVICE","FOREGROUND_SERVICE_MEDIA_PLAYBACK","WAKE_LOCK","POST_NOTIFICATIONS") {
        $name = "android.permission.$permission"
        if (!$xml.SelectSingleNode("/manifest/uses-permission[@*='$name']")) {
            $entry = $xml.CreateElement("uses-permission")
            $null = $entry.SetAttribute("name",$ns,$name)
            $null = $xml.DocumentElement.PrependChild($entry)
        }
    }
    $null = $xml.manifest.application.SetAttribute("allowBackup",$ns,"false")
    if (!$xml.SelectSingleNode("/manifest/application/service[@*='.PlaybackService']")) {
        $service = $xml.CreateElement("service")
        $null = $service.SetAttribute("name",$ns,".PlaybackService")
        $null = $service.SetAttribute("exported",$ns,"false")
        $null = $service.SetAttribute("foregroundServiceType",$ns,"mediaPlayback")
        $null = $xml.manifest.application.AppendChild($service)
    }
    $xml.Save((Resolve-Path $manifest).Path)
    if (!$xml.SelectSingleNode('/manifest/queries/intent/data[@*="https"]')) {
        $queries = $xml.CreateElement("queries")
        $queries.InnerXml = '<intent xmlns:android="http://schemas.android.com/apk/res/android"><action android:name="android.intent.action.VIEW"/><data android:scheme="https"/></intent>'
        $null = $xml.DocumentElement.AppendChild($queries)
        $xml.Save((Resolve-Path $manifest).Path)
    }
}
& .\node_modules\.bin\tauri.cmd android @args
exit $LASTEXITCODE
