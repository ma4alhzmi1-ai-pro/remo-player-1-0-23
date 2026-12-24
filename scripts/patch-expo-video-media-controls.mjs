import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const root = process.cwd();
const sourceRoot = resolve(root, "node_modules/expo-video/android/src/main/java/expo/modules/video");

if (!existsSync(sourceRoot)) {
  console.log("expo-video android source not found, skipping patch");
  process.exit(0);
}

function patchFile(relativePath, replacements) {
  const path = resolve(sourceRoot, relativePath);
  if (!existsSync(path)) return;
  let source = readFileSync(path, "utf8");
  for (const [before, after] of replacements) {
    if (source.includes(after)) continue;
    if (!source.includes(before)) {
      console.warn(`[patch-expo-video] Pattern not found in ${relativePath}, skipping this hunk.`);
      continue;
    }
    source = source.replace(before, after);
  }
  if (relativePath === "playbackService/ExpoVideoPlaybackService.kt") {
    // Older expo-video sources already define skip next/previous. Remove a
    // duplicate block left by older versions of this patch before compiling.
    source = source.replace(`  private val commandSkipNext = SessionCommand(SKIP_NEXT_COMMAND, Bundle.EMPTY)\n  private val commandSkipPrevious = SessionCommand(SKIP_PREVIOUS_COMMAND, Bundle.EMPTY)\n  private val skipNextButton = CommandButton.Builder()\n    .setDisplayName("Next")\n    .setSessionCommand(commandSkipNext)\n    .setIconResId(androidx.media3.session.R.drawable.media3_icon_skip_forward)\n    .build()\n  private val skipPreviousButton = CommandButton.Builder()\n    .setDisplayName("Previous")\n    .setSessionCommand(commandSkipPrevious)\n    .setIconResId(androidx.media3.session.R.drawable.media3_icon_skip_back)\n    .build()\n`, "");
    source = source.replace(/\.setCustomLayout\(ImmutableList\.of\(skipPreviousButton, playPauseButton, seekBackwardButton, seekForwardButton, skipNextButton\)\)/g, ".setCustomLayout(ImmutableList.of(skipPreviousButton, playPauseButton, skipNextButton))");
    source = source.replace(/\.setCustomLayout\(ImmutableList\.of\(skipPreviousButton, seekBackwardButton, seekForwardButton, skipNextButton\)\)/g, ".setCustomLayout(ImmutableList.of(skipPreviousButton, playPauseButton, skipNextButton))");
  }
  writeFileSync(path, source);
}

// 1. VideoMediaSessionCallback.kt
patchFile("playbackService/VideoMediaSessionCallback.kt", [
  [
    `            .add(Player.COMMAND_SEEK_FORWARD)\n            .add(Player.COMMAND_SEEK_BACK)\n            .build()`,
    `            .add(Player.COMMAND_SEEK_FORWARD)\n            .add(Player.COMMAND_SEEK_BACK)\n            .add(Player.COMMAND_SEEK_TO_NEXT)\n            .add(Player.COMMAND_SEEK_TO_PREVIOUS)\n            .build()`,
  ],
  [
    `            .add(SessionCommand(ExpoVideoPlaybackService.SEEK_BACKWARD_COMMAND, Bundle.EMPTY))\n            .add(SessionCommand(ExpoVideoPlaybackService.SEEK_FORWARD_COMMAND, Bundle.EMPTY))\n            .build()`,
    `            .add(SessionCommand(ExpoVideoPlaybackService.SEEK_BACKWARD_COMMAND, Bundle.EMPTY))\n            .add(SessionCommand(ExpoVideoPlaybackService.SEEK_FORWARD_COMMAND, Bundle.EMPTY))\n            .add(SessionCommand(ExpoVideoPlaybackService.SKIP_NEXT_COMMAND, Bundle.EMPTY))\n            .add(SessionCommand(ExpoVideoPlaybackService.SKIP_PREVIOUS_COMMAND, Bundle.EMPTY))\n            .build()`,
  ],
  [
    `      ExpoVideoPlaybackService.SEEK_BACKWARD_COMMAND -> session.player.seekTo(session.player.currentPosition - ExpoVideoPlaybackService.SEEK_INTERVAL_MS)\n    }`,
    `      ExpoVideoPlaybackService.SEEK_BACKWARD_COMMAND -> session.player.seekTo(session.player.currentPosition - ExpoVideoPlaybackService.SEEK_INTERVAL_MS)\n      ExpoVideoPlaybackService.SKIP_NEXT_COMMAND -> ExpoVideoPlaybackService.dispatchMediaAction("next", session.player)\n      ExpoVideoPlaybackService.SKIP_PREVIOUS_COMMAND -> ExpoVideoPlaybackService.dispatchMediaAction("previous", session.player)\n    }`,
  ],
  [
    `  override fun onCustomCommand(session: MediaSession, controller: MediaSession.ControllerInfo, customCommand: SessionCommand, args: Bundle): ListenableFuture<SessionResult> {`,
    `  override fun onPlayerCommandRequest(session: MediaSession, controller: MediaSession.ControllerInfo, playerCommand: Int): Int {\n    if (playerCommand == Player.COMMAND_SEEK_TO_NEXT) {\n      ExpoVideoPlaybackService.dispatchMediaAction("next", session.player)\n      return MediaSession.ConnectionResult.RESULT_SUCCESS\n    } else if (playerCommand == Player.COMMAND_SEEK_TO_PREVIOUS) {\n      ExpoVideoPlaybackService.dispatchMediaAction("previous", session.player)\n      return MediaSession.ConnectionResult.RESULT_SUCCESS\n    }\n    return super.onPlayerCommandRequest(session, controller, playerCommand)\n  }\n\n  override fun onCustomCommand(session: MediaSession, controller: MediaSession.ControllerInfo, customCommand: SessionCommand, args: Bundle): ListenableFuture<SessionResult> {`,
  ],
]);

// 2. ExpoVideoPlaybackService.kt
patchFile("playbackService/ExpoVideoPlaybackService.kt", [
  [
    `  private val commandSeekBackward = SessionCommand(SEEK_BACKWARD_COMMAND, Bundle.EMPTY)`,
    `  private val commandSeekBackward = SessionCommand(SEEK_BACKWARD_COMMAND, Bundle.EMPTY)\n  private val playPauseButton = CommandButton.Builder(CommandButton.ICON_PLAY)\n    .setDisplayName("Play/Pause")\n    .setPlayerCommand(Player.COMMAND_PLAY_PAUSE)\n    .build()`,
  ],
  [
    `      .setCustomLayout(ImmutableList.of(seekBackwardButton, seekForwardButton))`,
    `      .setCustomLayout(ImmutableList.of(skipPreviousButton, playPauseButton, skipNextButton))`,
  ],
  [
    `      .setCustomLayout(ImmutableList.of(skipPreviousButton, seekBackwardButton, seekForwardButton, skipNextButton))`,
    `      .setCustomLayout(ImmutableList.of(skipPreviousButton, playPauseButton, skipNextButton))`,
  ],
  [
    `  private val mediaSessions = mutableMapOf<ExoPlayer, MediaSession>()`,
    `  private val mediaSessions = mutableMapOf<ExoPlayer, MediaSession>()\n  private val videoPlayers = mutableMapOf<ExoPlayer, VideoPlayer>()`,
  ],
  [
    `    val mediaSession = MediaSession.Builder(this, player)`,
    `    videoPlayers[player] = videoPlayer\n    val mediaSession = MediaSession.Builder(this, player)`,
  ],
  [
    `    val session = mediaSessions.remove(player)`,
    `    videoPlayers.remove(player)\n    val session = mediaSessions.remove(player)`,
  ],
  [
    `  private fun cleanup() {\n    hideAllNotifications()\n    mediaSessions.forEach { (_, session) ->\n      session.release()\n    }\n    mediaSessions.clear()\n  }`,
    `  private fun cleanup() {\n    hideAllNotifications()\n    mediaSessions.forEach { (_, session) ->\n      session.release()\n    }\n    mediaSessions.clear()\n    videoPlayers.clear()\n  }`,
  ],
  [
    `    const val SEEK_BACKWARD_COMMAND = "SEEK_REWIND"`,
    `    const val SEEK_BACKWARD_COMMAND = "SEEK_REWIND"\n    const val SKIP_NEXT_COMMAND = "expo.modules.video.action.SKIP_NEXT"\n    const val SKIP_PREVIOUS_COMMAND = "expo.modules.video.action.SKIP_PREVIOUS"\n    private var activeServiceInstance: ExpoVideoPlaybackService? = null\n\n    fun dispatchMediaAction(action: String, player: androidx.media3.common.Player) {\n      val targetPlayer = player as? ExoPlayer ?: return\n      val vp = activeServiceInstance?.videoPlayers?.get(targetPlayer)\n      vp?.dispatchMediaControlAction(action)\n    }`,
  ],
  [
    `  override fun onBind(intent: Intent?): IBinder {\n    super.onBind(intent)\n    return binder\n  }`,
    `  override fun onBind(intent: Intent?): IBinder {\n    super.onBind(intent)\n    activeServiceInstance = this\n    return binder\n  }`,
  ],
  [
    `  override fun onDestroy() {\n    cleanup()\n    super.onDestroy()\n  }`,
    `  override fun onDestroy() {\n    cleanup()\n    if (activeServiceInstance == this) {\n      activeServiceInstance = null\n    }\n    super.onDestroy()\n  }`,
  ],
]);

// 3. VideoPlayer.kt
patchFile("player/VideoPlayer.kt", [
  [
    "package expo.modules.video.player\n",
    "package expo.modules.video.player\nimport android.media.audiofx.LoudnessEnhancer\n",
  ],
  [
    "  override fun emitTimeUpdate() {",
    "  private var videoLoudnessEnhancer: LoudnessEnhancer? = null\n  var boostGain: Float = 0f\n\n  fun applyVolumeBoost(boost: Float) {\n    boostGain = boost.coerceIn(0f, 1f)\n    try {\n      if (boostGain <= 0.001f) {\n        try { videoLoudnessEnhancer?.enabled = false } catch (_: Exception) {}\n        try { videoLoudnessEnhancer?.release() } catch (_: Exception) {}\n        videoLoudnessEnhancer = null\n        return\n      }\n      val sId = player.audioSessionId\n      if (videoLoudnessEnhancer == null && sId > 0) {\n        videoLoudnessEnhancer = LoudnessEnhancer(sId)\n      }\n      videoLoudnessEnhancer?.let {\n        it.setTargetGain((boostGain * 2500f).toInt().coerceIn(0, 3000))\n        it.enabled = true\n      }\n    } catch (_: Exception) {\n      try { videoLoudnessEnhancer?.release() } catch (_: Exception) {}\n      videoLoudnessEnhancer = null\n    }\n  }\n\n  fun dispatchMediaControlAction(action: String) {\n    appContext.mainQueue.launch {\n      emit(\"mediaControlAction\", mapOf(\"action\" to action))\n    }\n  }\n\n  override fun emitTimeUpdate() {",
  ],
  [
    "      player.removeListener(playerListener)\n      player.release()",
    "      try { videoLoudnessEnhancer?.release() } catch (_: Exception) {}\n      videoLoudnessEnhancer = null\n      player.removeListener(playerListener)\n      player.release()",
  ],
]);

// 4. VideoModule.kt
patchFile("VideoModule.kt", [
  [
    "      Function(\"pause\") { ref: VideoPlayer ->\n        appContext.mainQueue.launch {\n          ref.player.pause()\n        }\n      }",
    "      Function(\"pause\") { ref: VideoPlayer ->\n        appContext.mainQueue.launch {\n          ref.player.pause()\n        }\n      }\n\n      Function(\"setVolumeBoost\") { ref: VideoPlayer, boost: Double ->\n        appContext.mainQueue.launch {\n          ref.applyVolumeBoost(boost.toFloat())\n        }\n      }\n\n      Property(\"audioSessionId\")\n        .get { ref: VideoPlayer ->\n          ref.player.audioSessionId\n        }",
  ],
]);

console.log("expo-video patch applied successfully");
