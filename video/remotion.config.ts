import { Config } from '@remotion/cli/config'
import { inlineFonts } from './webpack.ts'

Config.setEntryPoint('src/index.ts')
Config.setVideoImageFormat('jpeg')
Config.setJpegQuality(95)
Config.setCodec('h264')
// Together under the 10 MB that GitHub takes from a free account.
Config.setCrf(26)
Config.setAudioBitrate('96k')
Config.setX264Preset('slow')
Config.overrideWebpackConfig(inlineFonts)
