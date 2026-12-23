import { Config } from '@remotion/cli/config'
import { inlineFonts } from './webpack.ts'

Config.setEntryPoint('src/index.ts')
Config.setVideoImageFormat('jpeg')
Config.setJpegQuality(95)
Config.setCodec('h264')
// Together under the 10 MB that GitHub takes from a free account.
Config.setCrf(28)
Config.setAudioBitrate('96k')
Config.setX264Preset('slow')
// Large flat areas and hard edges, which is what x264's setting for cartoons is for. When the camera
// moves, everything goes further between two frames than x264 looks by default, and it would store most
// of the picture again. A whole picture every 8 seconds is often enough to seek by.
const X264 = ['-tune', 'animation', '-g', '480', '-x264-params', 'me=umh:merange=64']
Config.overrideFfmpegCommand(({ args }) => {
  const at = args.indexOf('-preset')
  return at === -1 ? args : args.toSpliced(at, 0, ...X264)
})
Config.overrideWebpackConfig(inlineFonts)
