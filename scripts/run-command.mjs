import { dirname, join } from 'node:path'

/** Invoke npm and Gradle without relying on Unix launcher scripts or cmd quoting. */
export function commandFor(command, args, env = process.env, platform = process.platform) {
  if (platform !== 'win32') return { file: command, args }
  if (command === 'npm' || command === 'npx') {
    const npmBin = env.npm_execpath ? dirname(env.npm_execpath) : join(dirname(process.execPath), 'node_modules', 'npm', 'bin')
    return { file: process.execPath, args: [join(npmBin, command === 'npm' ? 'npm-cli.js' : 'npx-cli.js'), ...args] }
  }
  if (/(?:^|[\\/])gradlew(?:\.bat)?$/.test(command)) {
    if (!env.JAVA_HOME) throw new Error('JAVA_HOME is required for the Android build')
    return { file: join(env.JAVA_HOME, 'bin', 'java.exe'), args: ['-Dorg.gradle.appname=gradlew', '-classpath', join(dirname(command), 'gradle', 'wrapper', 'gradle-wrapper.jar'), 'org.gradle.wrapper.GradleWrapperMain', ...args] }
  }
  return { file: command, args }
}
