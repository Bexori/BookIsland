/** Optional BookIsland download endpoint. Not deployed by source changes. */
import { detectPlatform, parsePlatformReleases, type PlatformDownload, type PackageKind, type PlatformId } from '../../src/services/aboutLinks.ts'
const REPO = 'Bexori/BookIsland'
const RELEASES = 'https://github.com/' + REPO + '/releases'
const TARGETS: Record<string, [PlatformId, PackageKind]> = {
  windows: ['windows','installer'], 'windows-arm64':['windows','windowsArm64'],
  mac:['mac','appleSilicon'], 'mac-intel':['mac','intel'], linux:['linux','appimage'],
  'linux-deb':['linux','deb'], 'linux-rpm':['linux','rpm'], android:['android','apk'],
}
function redirect(url: string) { return new Response(null,{status:302,headers:{location:url,'cache-control':'no-store'}}) }
export default {
  async fetch(request: Request, _env: unknown, _ctx: unknown): Promise<Response> {
    if (!['GET','HEAD'].includes(request.method)) return new Response('method not allowed',{status:405})
    const url=new URL(request.url)
    let name=url.pathname.replace(/^\/(?:BookIsland\/)?download\/?/i,'').replace(/\/+$/,'').toLowerCase()
    if (!name) {
      const platform=detectPlatform(request.headers.get('user-agent')??'')
      if (!platform || platform==='ios') return redirect(RELEASES)
      if (platform==='windows') {
        const arch=request.headers.get('sec-ch-ua-arch')
        if (arch==='"arm"') name='windows-arm64'
        else if (arch==='"x86"') name='windows'
        else return redirect(RELEASES)
      } else name=platform
    }
    if (name!=='latest.json' && !TARGETS[name]) return redirect(RELEASES)
    let items: PlatformDownload[]=[]
    try {
      const res=await fetch('https://api.github.com/repos/'+REPO+'/releases?per_page=100',{headers:{accept:'application/vnd.github+json','user-agent':'BookIsland-download-worker'},signal:AbortSignal.timeout(8000)})
      if (!res.ok) throw new Error('HTTP '+res.status)
      items=parsePlatformReleases(await res.json(),'github',REPO)
    } catch {
      if (name==='latest.json') return Response.json({name:'BookIsland',source:'github',platforms:[]},{status:503})
      return redirect(RELEASES)
    }
    if (name==='latest.json') return Response.json({name:'BookIsland',homepage:'https://github.com/'+REPO,source:'github',platforms:items})
    const [platform,kind]=TARGETS[name]
    const asset=items.find(p=>p.platform===platform)?.packages.find(p=>p.kind===kind)
    return redirect(asset?.url??RELEASES)
  },
}
