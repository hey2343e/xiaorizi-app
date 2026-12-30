/**
 * 翻书用的那张纸（docs/02 §7.3），给 monthPager.ts 用，由设计窗口维护，请不要修改数值。
 *
 * 和手机上看书的软件一样的做法：趁闲着把每一页拍成一张图，交给显卡；翻的时候页面本身一动不动，
 * 只在上面盖一块画布，让显卡把这一张图弯过去。一帧只画两张图（弯着的那页、底下那页），不用拼一百多个小图层。
 * 现在只在 Chrome 内核里用；拍不出图时返回 null，monthPager.ts 照旧用复印件翻。
 */

/** 一段纸：from 是纸上的位置，x、z 是弯过去以后在哪，dark 有多暗（0 到 1），angle 弯了多少 */
export interface Bent { from: number; x: number; z: number; dark: number; angle: number }
export interface Paper {
  /** 这台手机拍不拍得出来 */
  works: () => boolean;
  /** 这一页的图拍好了，而且和现在的页面一样。loose：只差选中的是哪天也算，刚翻完马上再翻时用 */
  has: (page: HTMLElement, loose?: boolean) => boolean;
  /** 给这几页拍照，一次一页。还有没拍完的返回 true */
  shoot: (pages: HTMLElement[]) => boolean;
  /** 这一页改了，图旧了。slight：只是换了选中哪天 */
  stale: (page: HTMLElement, slight?: boolean) => void;
  /** 画一帧：top 是弯着的那页，under 是底下那页（null = 没拍好，露出真的页面）；slant 斜多少；edge 纸边那条线上、中、下各多宽 */
  draw: (top: HTMLElement, under: HTMLElement | null, bent: Bent[], slant: number, edge: number[]) => void;
  /** 收起来。later：等底下的页面画好了再收，免得闪一下 */
  hide: (later: boolean) => void;
  drop: () => void;
}

const FAR = 2200; // 从多远看这张纸，和 handdrawn.css 里 .hd-leaf 的 perspective 一样
const EYE = 0.45; // 从多高看，和 perspective-origin 一样
const SHARP = 3; // 图最多拍几倍清楚，再清楚看不出来，只是占内存
const LINK = /url\("?(?!data:|#)([^")]+)"?\)/g; // 样式里引用的图
const HOLD = 3; // 翻完以后多盖几帧，等底下的页面画好

const VERTEX = `#version 300 es
in vec2 a; in vec4 b; uniform vec2 u_view, u_size; uniform vec3 u_lean; out vec2 at; out vec2 tone;
void main(){
  float s=u_lean.x,c=u_lean.y; vec2 onPage=vec2(a.x*c-a.y*s,a.x*s+a.y*c+u_size.y*.5);
  vec2 p=vec2(b.x*c-a.y*s,b.x*s+a.y*c+u_size.y*.5); float w=1.-b.y/${FAR}.; vec2 eye=vec2(u_size.x*.5,u_size.y*${EYE});
  p=eye*w+(p-eye)+vec2(0.,u_lean.z*w);
  at=onPage; tone=b.zw; gl_Position=vec4(p.x/u_view.x*2.-w,w-p.y/u_view.y*2.,0.,w);
}`;
const FRAGMENT = `#version 300 es
precision highp float; in vec2 at; in vec2 tone; uniform sampler2D u_page; uniform vec2 u_size; uniform float u_tall; uniform vec3 u_ink, u_back, u_edge; out vec4 color;
void main(){
  vec2 soft=max(fwidth(at),vec2(1e-4)); vec2 inside=clamp(at/soft+.5,0.,1.)*clamp((u_size-at)/soft+.5,0.,1.); float shown=inside.x*inside.y;
  if(shown<=0.)discard;
  vec3 look=tone.y>1.508?u_back:texture(u_page,vec2(at.x/u_size.x,at.y/u_tall)).rgb;
  look=mix(look,u_ink,.11*tone.x);
  // 纸边的线：上、中、下各要多宽，中间的按高低算
  float high=at.y/u_size.y*2.; float edge=high<1.?mix(u_edge.x,u_edge.y,high):mix(u_edge.y,u_edge.z,high-1.);
  if(edge>0.)look=mix(look,u_ink,clamp((at.x-u_size.x+edge)/soft.x+.5,0.,1.));
  color=vec4(look*shown,shown);
}`;

/** 页面里能滚动的（和 monthPager.ts 的 ROLLS 一样），拍照时要跟着滚到同一个地方 */
export function attachPaper(root: HTMLElement, rolls: string, onReady: () => void): Paper | null {
  if (!('chrome' in window) && !/ Chrome\//.test(navigator.userAgent)) return null;
  type Old = 0 | 1 | 2; // 1 = 只差选中哪天，2 = 真的旧了
  interface Shot { texture: WebGLTexture; width: number; height: number; tall: number; top: number; look: string; rolled: string; old: Old; ink: number[]; back: number[] }
  const canvas = document.createElement('canvas');
  canvas.className = 'hd-paper-flip';
  canvas.setAttribute('aria-hidden', 'true');
  const gl = canvas.getContext('webgl2', { alpha: true, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance' });
  if (!gl) return null;
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  const at = Object.fromEntries(['view', 'size', 'lean', 'page', 'tall', 'edge', 'ink', 'back'].map((name) => [name, gl.getUniformLocation(program, `u_${name}`)]));
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  for (const [name, size, from] of [['a', 2, 0], ['b', 4, 8]] as const) {
    const spot = gl.getAttribLocation(program, name);
    gl.enableVertexAttribArray(spot);
    gl.vertexAttribPointer(spot, size, gl.FLOAT, false, 24, from);
  }
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

  const shots = new Map<HTMLElement, Shot>();
  let broken = false;
  let busy = false;
  let hiding = 0;
  const desk = document.createElement('canvas'); // 先把图画在这里，再交给显卡
  const pen = desk.getContext('2d');
  canvas.addEventListener('webglcontextlost', () => {
    broken = true;
    canvas.remove();
  });

  const sharp = (): number => Math.min(SHARP, devicePixelRatio || 1);
  /** 颜色、字号、点阵这些变了，图也要重拍 */
  const lookNow = (): string => {
    const html = document.documentElement;
    return [root.clientWidth, sharp(), getComputedStyle(html).fontSize, root.getAttribute('style'), ...Array.from(html.attributes, (one) => `${one.name}=${one.value}`)].join('|');
  };
  const rolledOf = (page: HTMLElement): (readonly [number, number])[] => Array.from(page.querySelectorAll<HTMLElement>(rolls), (el) => [el.scrollTop, el.scrollLeft] as const);
  const fresh = (page: HTMLElement, look: string, loose = false): boolean => {
    const shot = shots.get(page);
    return shot !== undefined && shot.old <= (loose ? 1 : 0) && shot.look === look && page.isConnected && shot.height === page.offsetHeight && shot.tall >= root.clientHeight - shot.top && shot.rolled === rolledOf(page).join();
  };

  /** 从全站样式里挑出这几页用得到的：带类名的规则，里面的类名一个都没出现过就不要。样式越少，拍得越快 */
  const pick = (rules: CSSRuleList, base: string): string => {
    let css = '';
    for (const rule of rules) {
      if (rule instanceof CSSKeyframesRule || rule instanceof CSSImportRule) continue; // 拍的是停住的样子，不要动画
      if (rule instanceof CSSStyleRule) {
        const names = Array.from(rule.selectorText.matchAll(/\.((?:[\w-]|\\.)+)/g), (one) => one[1]!.replace(/\\(.)/g, '$1'));
        if (names.length === 0 || rule.selectorText.includes(':not(') || names.some((name) => known.has(name))) css += `${rule.cssText.replace(LINK, (_, url: string) => `url("${new URL(url, base).href}")`)}\n`;
      } else if (rule instanceof CSSMediaRule) {
        if (matchMedia(rule.conditionText).matches) css += pick(rule.cssRules, base);
      } else if (rule instanceof CSSSupportsRule) {
        if (CSS.supports(rule.conditionText)) css += pick(rule.cssRules, base);
      } else if (rule instanceof CSSLayerBlockRule) css += `@layer ${rule.name}{${pick(rule.cssRules, base)}}\n`;
      else css += `${rule.cssText}\n`;
    }
    return css;
  };
  const known = new Set<string>(['hd-leaf', 'hd-leaf__page']); // 页面里出现过的类名
  const pictures = new Map<string, string>(); // 样式里用到的小图，换成写在里面的
  let sheet = ''; // 挑好的样式，已经写成网址能用的样子
  /** 准备样式：页面里有了新的类名才重新挑 */
  const styles = async (): Promise<string> => {
    const before = known.size;
    for (let up: Element | null = root; up; up = up.parentElement) up.classList.forEach((name) => known.add(name));
    for (const el of root.querySelectorAll('[class]')) el.classList.forEach((name) => known.add(name));
    if (sheet !== '' && known.size === before) return sheet;
    let css = '';
    for (const one of document.styleSheets) {
      try {
        css += pick(one.cssRules, one.href ?? document.baseURI);
      } catch {
        // 别处来的样式读不到，跳过
      }
    }
    for (const [, link] of css.matchAll(LINK)) {
      if (link === undefined || pictures.has(link)) continue;
      const blob = await (await fetch(link)).blob();
      pictures.set(link, await new Promise<string>((done) => {
        const reader = new FileReader();
        reader.onload = () => done(String(reader.result));
        reader.readAsDataURL(blob);
      }));
    }
    css = css.replace(LINK, (_, link: string) => `url("${pictures.get(link)}")`);
    css += '*,*::before,*::after{animation:none!important;transition:none!important}';
    return (sheet = encodeURIComponent(`<style>${css.replaceAll('&', '&amp;').replaceAll('<', '&lt;')}</style>`));
  };

  /** 把颜色写法换成 0 到 1 的三个数 */
  const rgb = (value: string): number[] => {
    const known = colors.get(value);
    if (known) return known;
    const dot = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
    dot.fillStyle = value.trim();
    dot.fillRect(0, 0, 1, 1);
    const parts = Array.from(dot.getImageData(0, 0, 1, 1).data.slice(0, 3), (one) => one / 255);
    colors.set(value, parts);
    return parts;
  };
  const colors = new Map<string, number[]>();

  /** 照着页面写一张 SVG，里面就是这一页和全站的样式 */
  const write = (page: HTMLElement, css: string, width: number, tall: number, rolled: (readonly [number, number])[]): string => {
    const copy = page.cloneNode(true) as HTMLElement;
    for (const name of ['data-at', 'data-leaf', 'data-shown', 'data-flip', 'data-under', 'inert', 'aria-hidden']) copy.removeAttribute(name);
    copy.className = 'hd-page hd-leaf__page';
    copy.style.cssText = `left:0;width:${width}px;height:${tall}px`;
    copy.querySelectorAll<HTMLElement>(rolls).forEach((el, n) => {
      const [y, x] = rolled[n] ?? [0, 0];
      if (x || y) for (const one of el.children) (one as HTMLElement).style.translate = `${-x}px ${-y}px`;
    });
    for (const el of copy.querySelectorAll('.hd-days:not([data-shown]) > .hd-dayview')) el.remove();
    let inner: HTMLElement = document.createElement('div');
    inner.className = 'hd-leaf';
    inner.style.display = 'contents';
    inner.append(copy);
    const attributes = (from: Element, to: Element): void => {
      for (const { name, value } of from.attributes) if (/^(class|lang|style|data-)/.test(name)) to.setAttribute(name, value);
    };
    for (let up: HTMLElement | null = root; up && up !== document.documentElement; up = up.parentElement) {
      const around = document.createElement('div');
      attributes(up, around);
      around.style.setProperty('display', 'contents', 'important');
      around.append(inner);
      inner = around;
    }
    const body = getComputedStyle(root);
    const outer = document.createElement('div');
    outer.style.cssText = `font:${body.font};letter-spacing:${body.letterSpacing};color:${body.color}`;
    outer.append(inner);
    const html = document.documentElement;
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    attributes(html, svg);
    svg.setAttribute('viewBox', `0 0 ${width} ${tall}`);
    svg.setAttribute('width', String(Math.round(width * sharp())));
    svg.setAttribute('height', String(Math.round(tall * sharp())));
    svg.style.fontSize = getComputedStyle(html).fontSize;
    const inside = document.createElementNS('http://www.w3.org/2000/svg', 'foreignObject');
    inside.setAttribute('width', String(width));
    inside.setAttribute('height', String(tall));
    inside.append(outer);
    svg.append(inside);
    const text = new XMLSerializer().serializeToString(svg);
    const start = text.indexOf('>') + 1; // 样式插在最前面
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text.slice(0, start))}${css}${encodeURIComponent(text.slice(start))}`;
  };

  const take = async (page: HTMLElement): Promise<void> => {
    const css = await styles();
    const width = root.clientWidth;
    const height = page.offsetHeight;
    const top = page.offsetTop;
    if (width === 0 || height === 0 || !pen) return;
    const tall = Math.max(height, root.clientHeight - top);
    const rolled = rolledOf(page);
    const own = getComputedStyle(root);
    const [paper, ink] = [own.getPropertyValue('--hd-page') || own.getPropertyValue('--paper'), own.getPropertyValue('--ink')];
    const shot = { width, height, tall, top, look: lookNow(), rolled: rolled.join() };
    taking = { page, old: 0 }; // 拍的时候又改了，拍出来就是旧的
    const image = new Image();
    image.src = write(page, css, width, tall, rolled);
    await image.decode();
    await new Promise((done) => setTimeout(done, 0)); // 分两下做，不挡点按
    if (broken) return;
    const [w, h] = [Math.round(width * sharp()), Math.round(tall * sharp())];
    const [inked, papered] = [rgb(ink), rgb(paper)];
    if (desk.width !== w || desk.height !== h) [desk.width, desk.height] = [w, h];
    else pen.clearRect(0, 0, w, h);
    pen.drawImage(image, 0, 0, w, h);
    const texture = shots.get(page)?.texture ?? gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    for (const [name, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]] as const) gl.texParameteri(gl.TEXTURE_2D, name, value);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, desk);
    shots.set(page, { ...shot, texture, old: taking.old, ink: inked, back: papered.map((one, n) => one * 0.97 + inked[n]! * 0.03) });
    size();
  };
  let taking: { page: HTMLElement; old: Old } | null = null;
  /** 画布和日历一样大。先弄好，手指一动就不用再弄 */
  const size = (): void => {
    if (!canvas.isConnected) root.append(canvas);
    const [w, h] = [root.clientWidth, root.clientHeight];
    const [wide, high] = [Math.round(w * sharp()), Math.round(h * sharp())];
    if (canvas.width === wide && canvas.height === high) return;
    [canvas.width, canvas.height] = [wide, high];
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
  };

  const sheetOf = (shot: Shot, bent: Bent[], slant: number, edge: number[], height: number): void => {
    const half = height / 2 + Math.abs(Math.sin(slant)) * shot.width;
    const points = new Float32Array(bent.length * 12);
    bent.forEach(({ from, x, z, dark, angle }, n) => {
      points.set([from, -half, x, z, dark, angle, from, half, x, z, dark, angle], n * 12);
    });
    gl.bufferData(gl.ARRAY_BUFFER, points, gl.DYNAMIC_DRAW);
    gl.bindTexture(gl.TEXTURE_2D, shot.texture);
    gl.uniform2f(at.view!, root.clientWidth, canvas.height / sharp());
    gl.uniform2f(at.size!, shot.width, height);
    gl.uniform3f(at.lean!, Math.sin(slant), Math.cos(slant), shot.top);
    gl.uniform1f(at.tall!, shot.tall);
    gl.uniform3fv(at.edge!, edge);
    gl.uniform3fv(at.ink!, shot.ink);
    gl.uniform3fv(at.back!, shot.back);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, bent.length * 2);
  };

  return {
    works: () => !broken,
    has: (page, loose) => !broken && canvas.isConnected && canvas.height >= Math.round(root.clientHeight * sharp()) && fresh(page, lookNow(), loose),
    shoot: (pages) => {
      for (const [page, { texture }] of shots) {
        if (pages.includes(page)) continue;
        gl.deleteTexture(texture);
        shots.delete(page);
      }
      if (broken || busy) return busy;
      const look = lookNow();
      const page = pages.find((one) => !fresh(one, look, true)) ?? pages.find((one) => !fresh(one, look)); // 只差选中哪天的，排在后面
      if (!page) {
        if (canvas.dataset.on === undefined) size();
        return false;
      }
      busy = true;
      take(page)
        .catch(() => {
          broken = true; // 这台手机拍不出来，以后都用复印件
          canvas.remove();
        })
        .finally(() => {
          busy = false;
          taking = null;
          onReady();
        });
      return true;
    },
    stale: (page, slight) => {
      const old = slight ? 1 : 2;
      const shot = shots.get(page);
      if (shot && shot.old < old) shot.old = old;
      if (taking?.page === page && taking.old < old) taking.old = old;
    },
    draw: (top, under, bent, slant, edge) => {
      const [a, b] = [shots.get(top), under && shots.get(under)];
      if (!a) return;
      cancelAnimationFrame(hiding);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      if (b) sheetOf(b, [0, b.width].map((from) => ({ from, x: from, z: 0, dark: 0, angle: 0 })), 0, [0, 0, 0], b.tall);
      sheetOf(a, bent, slant, edge, a.height);
      canvas.dataset.on = '';
    },
    hide: (later) => {
      cancelAnimationFrame(hiding);
      let left = later ? HOLD : 0;
      const step = (): void => {
        if (left-- > 0) hiding = requestAnimationFrame(step);
        else delete canvas.dataset.on;
      };
      step();
    },
    drop: () => {
      broken = true;
      cancelAnimationFrame(hiding);
      canvas.remove();
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}
