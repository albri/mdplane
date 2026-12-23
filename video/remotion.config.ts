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
// Large flat areas and hard edges, which is what x264's setting for cartoons is for.
Config.overrideFfmpegCommand(({ args }) => {
  const at = args.indexOf('-preset')
  return at === -1 ? args : args.toSpliced(at, 0, '-tune', 'animation')
})
Config.overrideWebpackConfig(inlineFonts)
