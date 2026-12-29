/**
 * 关于页全平台下载 + 读者群 (src/services/aboutLinks.ts): 两条版本线各取最新、镜像只认已校验版本、
 * 不信任外部地址、二维码过期即不显示。
 *
 *   npm run test:about-links
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import downloads from '../download-worker/src/index.ts'
import { IOS_TESTFLIGHT_URL, AUTHOR_WECHAT, COMMUNITY_BASE, detectPlatform, parseCommunity, parsePlatformReleases, parseWechatContact, iosDownload } from '../src/services/aboutLinks.ts'

const GH = 'https://github.com/Bexori/BookIsland/releases/download/'
const gh = (tag, names, extra = {}) => ({
  tag_name: tag,
  draft: false,
  prerelease: false,
  ...extra,
  assets: names.map(name => ({ name, size: 10 * 1048576, browser_download_url: `${GH}${tag}/${name}` })),
})
const desktop = v => [`LightRead-${v}-1.x86_64.rpm`, `BookIsland_${v}_aarch64.dmg`, `BookIsland_${v}_amd64.AppImage`, `BookIsland_${v}_amd64.deb`, `BookIsland_${v}_x64-setup.exe`, `BookIsland_${v}_x64.dmg`, 'BookIsland_aarch64.app.tar.gz', 'SHA256SUMS']
const apk = tag => [`BookIsland_${tag}_android_arm64.apk`, `BookIsland_${tag}_android_arm64.apk.json`, 'SHA256SUMS']

test('desktop and app lines each pick their newest release', () => {
  const list = [
    gh('v2.3.1', desktop('2.3.1')),
    gh('app-v2.3.0', apk('app-v2.3.0')),
    gh('v2.3.0', desktop('2.3.0')),
    gh('v2.2.5', [...desktop('2.2.5'), ...apk('v2.2.5')]),
    gh('v1.20.1', apk('v1.20.1')),
  ]
  const items = parsePlatformReleases(list, 'github')
  assert.deepEqual(items.map(i => [i.platform, i.version]), [['windows', '2.3.1'], ['mac', '2.3.1'], ['linux', '2.3.1'], ['android', '2.3.0']])
  assert.deepEqual(items.find(i => i.platform === 'mac').packages.map(p => p.kind), ['appleSilicon', 'intel'])
  assert.deepEqual(items.find(i => i.platform === 'linux').packages.map(p => p.kind), ['appimage', 'deb', 'rpm'])
  const android = items.find(i => i.platform === 'android').packages
  assert.equal(android.length, 1)
  assert.equal(android[0].url, `${GH}app-v2.3.0/BookIsland_app-v2.3.0_android_arm64.apk`)
  assert.equal(android[0].size, 10 * 1048576)
})

test('download worker only requests this fork, ignores mirror selection and omits unpublished iOS',async t=>{
 const calls=[];t.mock.method(globalThis,'fetch',async url=>{calls.push(url);return Response.json([gh('v0.1.1',['BookIsland_0.1.1_x64-setup.exe'])])});
 const get=path=>downloads.fetch(new Request('https://bookisland.example/download/'+path),{},{waitUntil(){}});
 assert.equal((await get('windows?mirror=gitcode')).headers.get('location'),GH+'v0.1.1/BookIsland_0.1.1_x64-setup.exe');
 assert.equal((await get('ios')).headers.get('location'),'https://github.com/Bexori/BookIsland/releases');
 const json=await(await get('latest.json')).json();assert.equal(json.platforms.some(p=>p.platform==='ios'),false);assert.ok(calls.every(url=>url.startsWith('https://api.github.com/repos/Bexori/BookIsland/')));
})

test('an older unified release still supplies the APK when no app-v release exists', () => {
  const items = parsePlatformReleases([gh('v2.3.1', desktop('2.3.1')), gh('v2.2.5', [...desktop('2.2.5'), ...apk('v2.2.5')])], 'github')
  assert.equal(items.find(i => i.platform === 'android').version, '2.2.5')
})

test('app-v tags never supply desktop installers', () => {
  const items = parsePlatformReleases([gh('app-v9.0.0', [...desktop('9.0.0'), ...apk('app-v9.0.0')]), gh('v2.3.1', desktop('2.3.1'))], 'github')
  assert.equal(items.find(i => i.platform === 'windows').version, '2.3.1')
  assert.equal(items.find(i => i.platform === 'android').version, '9.0.0')
})

test('drafts, prereleases, odd tags and foreign URLs are ignored', () => {
  const evil = gh('v3.0.0', desktop('3.0.0'))
  evil.assets = evil.assets.map(a => ({ ...a, browser_download_url: `https://evil.example/${a.name}` }))
  const items = parsePlatformReleases([
    gh('v9.0.0', desktop('9.0.0'), { draft: true }),
    gh('v8.0.0', desktop('8.0.0'), { prerelease: true }),
    gh('v7.0.0-beta', desktop('7.0.0')),
    evil,
    gh('v2.3.1', desktop('2.3.1')),
  ], 'github')
  assert.ok(items.every(i => i.version === '2.3.1'))
  // 没有任何 Release 安装包时为空, 调用方据此换下一个来源 (不能因为常驻的 iOS 项就当作取到了)
  assert.deepEqual(parsePlatformReleases(null, 'github'), [])
})

test('no inherited TestFlight, mirror packages, community image or author contact is exposed',()=>{
 assert.equal(IOS_TESTFLIGHT_URL,'');assert.deepEqual(iosDownload().packages,[]);
 assert.equal(COMMUNITY_BASE,'');assert.equal(parseCommunity({wechatGroup:{name:'old',image:'https://lightread-assets.jiangshu.ai/community/v1/a.png',expiresAt:'2099-01-01'}}),null);
 assert.equal(AUTHOR_WECHAT,'');assert.equal(parseWechatContact(null),'');assert.deepEqual(parsePlatformReleases([gh('v1.0.0',desktop('1.0.0'))],'gitcode'),[]);
})

test('platform detection distinguishes supported operating systems',()=>{assert.equal(detectPlatform('Windows NT 10.0'),'windows');assert.equal(detectPlatform('Android 15'),'android');assert.equal(detectPlatform('iPhone'),'ios')})
