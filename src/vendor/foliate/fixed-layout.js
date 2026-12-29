// BookIsland fork: correct page identity, ordered navigation and fixed-page contents.
import 'construct-style-sheets-polyfill'

const parseViewport = str => str
    ?.split(/[,;\s]/) // NOTE: technically, only the comma is valid
    ?.filter(x => x)
    ?.map(x => x.split('=').map(x => x.trim()))

const validViewport = value => {
    const raw = typeof value === 'string' ? Object.fromEntries(parseViewport(value) ?? []) : value
    const width = Number(raw?.width), height = Number(raw?.height)
    return Number.isFinite(width) && width > 0 && Number.isFinite(height) && height > 0
        ? { width, height } : null
}
const getViewport = (doc, viewport) => {
    const svg = doc.documentElement.localName === 'svg' ? doc.documentElement : doc.querySelector('svg')
    const box = svg?.getAttribute('viewBox')?.trim().split(/[\s,]+/)
    const svgSize = box && validViewport({ width: box[2], height: box[3] })
    const meta = validViewport(doc.querySelector('meta[name="viewport"]')?.getAttribute('content'))
    const bookSize = validViewport(viewport)
    const img = doc.querySelector('img')
    const imageSize = img && validViewport({ width: img.naturalWidth, height: img.naturalHeight })
    return meta || bookSize || imageSize || svgSize || { width: 1000, height: 2000 }
}

export class FixedLayout extends HTMLElement {
    static observedAttributes = ['zoom']
    #navigation = Promise.resolve()
    #disposed = false
    #loadAbort = new AbortController()
    #frameIndexes = new WeakMap()
    #enqueue(action) {
        const result = this.#navigation.then(() => this.#disposed ? undefined : action())
        this.#navigation = result.catch(() => {})
        return result
    }
    #root = this.attachShadow({ mode: 'closed' })
    #observer = new ResizeObserver(() => this.#render())
    #spreads
    #index = -1
    defaultViewport
    spread
    #portrait = false
    #left
    #right
    #center
    #side
    #zoom
    constructor() {
        super()

        const sheet = new CSSStyleSheet()
        this.#root.adoptedStyleSheets = [sheet]
        sheet.replaceSync(`:host {
            width: 100%;
            height: 100%;
            display: flex;
            justify-content: center;
            align-items: center;
            overflow: auto;
        }`)

        this.#observer.observe(this)
    }
    attributeChangedCallback(name, _, value) {
        switch (name) {
            case 'zoom':
                this.#zoom = value !== 'fit-width' && value !== 'fit-page'
                    ? parseFloat(value) : value
                this.#render()
                break
        }
    }
    async #createFrame({ index, src: srcOption }) {
        if (this.#disposed) throw new Error('Fixed page load cancelled')
        const srcOptionIsString = typeof srcOption === 'string'
        const src = srcOptionIsString ? srcOption : srcOption?.src
        const onZoom = srcOptionIsString ? null : srcOption?.onZoom
        const element = document.createElement('div')
        const iframe = document.createElement('iframe')
        element.append(iframe)
        this.#frameIndexes.set(iframe, index)
        Object.assign(iframe.style, {
            border: '0',
            display: 'none',
            overflow: 'hidden',
        })
        // `allow-scripts` is needed for events because of WebKit bug
        // https://bugs.webkit.org/show_bug.cgi?id=218086
        iframe.setAttribute('sandbox', 'allow-same-origin allow-scripts')
        iframe.setAttribute('scrolling', 'no')
        iframe.setAttribute('part', 'filter')
        this.#root.append(element)
        if (!src) return { blank: true, element, iframe }
        return new Promise((resolve, reject) => {
            let timer
            const cleanup = () => { clearTimeout(timer); this.#loadAbort.signal.removeEventListener('abort', abort) }
            const fail = error => { cleanup(); element.remove(); reject(error) }
            const abort = () => fail(new Error('Fixed page load cancelled'))
            this.#loadAbort.signal.addEventListener('abort', abort, { once: true })
            timer = setTimeout(() => fail(new Error('Fixed page load timed out')), 15000)
            iframe.addEventListener('error', () => fail(new Error('Fixed page load failed')), { once: true })
            iframe.addEventListener('load', () => {
                cleanup()
                const doc = iframe.contentDocument
                this.dispatchEvent(new CustomEvent('load', { detail: { doc, index } }))
                const { width, height } = getViewport(doc, this.defaultViewport)
                resolve({
                    element, iframe,
                    width: parseFloat(width),
                    height: parseFloat(height),
                    onZoom,
                })
            }, { once: true })
            iframe.src = src
        })
    }
    #render(side = this.#side) {
        if (!side) return
        const left = this.#left ?? {}
        const right = this.#center ?? this.#right
        const target = side === 'left' ? left : right
        const { width, height } = this.getBoundingClientRect()
        const portrait = this.spread !== 'both' && this.spread !== 'portrait'
            && height > width
        this.#portrait = portrait
        const blankWidth = left.width ?? right.width
        const blankHeight = left.height ?? right.height

        const scale = typeof this.#zoom === 'number' && !isNaN(this.#zoom)
            ? this.#zoom
            : this.#zoom === 'fit-width' ? (portrait || this.#center
                ? width / (target.width ?? blankWidth)
                : width / ((left.width ?? blankWidth) + (right.width ?? blankWidth)))
            : (portrait || this.#center
                ? Math.min(
                    width / (target.width ?? blankWidth),
                    height / (target.height ?? blankHeight))
                : Math.min(
                    width / ((left.width ?? blankWidth) + (right.width ?? blankWidth)),
                    height / Math.max(
                        left.height ?? blankHeight,
                        right.height ?? blankHeight)))

        const transform = frame => {
            let { element, iframe, width, height, blank, onZoom } = frame
            if (onZoom) onZoom({ doc: frame.iframe.contentDocument, scale })
            const iframeScale = onZoom ? scale : 1
            Object.assign(iframe.style, {
                width: `${width * iframeScale}px`,
                height: `${height * iframeScale}px`,
                transform: onZoom ? 'none' : `scale(${scale})`,
                transformOrigin: 'top left',
                display: blank ? 'none' : 'block',
            })
            Object.assign(element.style, {
                width: `${(width ?? blankWidth) * scale}px`,
                height: `${(height ?? blankHeight) * scale}px`,
                overflow: 'hidden',
                display: 'block',
                flexShrink: '0',
                marginBlock: 'auto',
            })
            if (portrait && frame !== target) {
                element.style.display = 'none'
            }
        }
        if (this.#center) {
            transform(this.#center)
        } else {
            transform(left)
            transform(right)
        }
    }
    async #showSpread({ left, right, center, side }) {
        const previous = Array.from(this.#root.childNodes)
        const old = { left: this.#left, right: this.#right, center: this.#center, side: this.#side }
        try {
            const nextCenter = center ? await this.#createFrame(center) : null
            const nextLeft = center ? null : await this.#createFrame(left)
            const nextRight = center ? null : await this.#createFrame(right)
            if (this.#disposed) throw new Error('Fixed page load cancelled')
            this.#left = nextLeft; this.#right = nextRight; this.#center = nextCenter
            this.#side = center ? 'center' : nextLeft.blank ? 'right' : nextRight.blank ? 'left' : side
            this.#render()
            // Moving an iframe resets its document in Chromium. New frames are
            // already mounted; commit by removing only the old elements.
            for (const element of previous) element.remove()
        } catch (error) {
            if (!this.#disposed) {
                for (const element of Array.from(this.#root.childNodes))
                    if (!previous.includes(element)) element.remove()
                this.#left = old.left; this.#right = old.right; this.#center = old.center; this.#side = old.side
            }
            throw error
        }
    }
    #goLeft() {
        if (this.#center || this.#left?.blank) return
        if (this.#portrait && this.#left?.element?.style?.display === 'none') {
            this.#right.element.style.display = 'none'
            this.#left.element.style.display = 'block'
            this.#side = 'left'
            return true
        }
    }
    #goRight() {
        if (this.#center || this.#right?.blank) return
        if (this.#portrait && this.#right?.element?.style?.display === 'none') {
            this.#left.element.style.display = 'none'
            this.#right.element.style.display = 'block'
            this.#side = 'right'
            return true
        }
    }
    open(book) {
        this.book = book
        const { rendition } = book
        this.spread = rendition?.spread
        this.defaultViewport = rendition?.viewport

        const rtl = book.dir === 'rtl'
        const ltr = !rtl
        this.rtl = rtl

        const linear = book.sections.filter(section => section.linear !== 'no')
        const main = linear.length ? linear : book.sections
        const auxiliary = linear.length ? book.sections.filter(section => section.linear === 'no') : []
        if (rendition?.spread === 'none')
            this.#spreads = main.map(section => ({ center: section }))
        else this.#spreads = main.reduce((arr, section, i) => {
            const last = arr[arr.length - 1]
            const { pageSpread } = section
            const newSpread = () => {
                const spread = {}
                arr.push(spread)
                return spread
            }
            if (pageSpread === 'center') {
                const spread = last.left || last.right ? newSpread() : last
                spread.center = section
            }
            else if (pageSpread === 'left') {
                const spread = last.center || last.left || ltr && i ? newSpread() : last
                spread.left = section
            }
            else if (pageSpread === 'right') {
                const spread = last.center || last.right || rtl && i ? newSpread() : last
                spread.right = section
            }
            else if (ltr) {
                if (last.center || last.right) newSpread().left = section
                else if (last.left || !i) last.right = section
                else last.left = section
            }
            else {
                if (last.center || last.left) newSpread().right = section
                else if (last.right || !i) last.left = section
                else last .right = section
            }
            return arr
        }, [{}])
        this.#spreads.push(...auxiliary.map(section => ({ center: section, auxiliary: true })))
    }
    get index() {
        const spread = this.#spreads[this.#index]
        const section = spread?.center ?? (this.#side === 'left'
            ? spread.left ?? spread.right : spread.right ?? spread.left)
        return this.book.sections.indexOf(section)
    }
    #reportLocation(reason) {
        this.dispatchEvent(new CustomEvent('relocate', { detail:
            { reason, range: null, index: this.index, fraction: 0, size: 1 } }))
    }
    getSpreadOf(section) {
        const spreads = this.#spreads
        for (let index = 0; index < spreads.length; index++) {
            const { left, right, center } = spreads[index]
            if (left === section) return { index, side: 'left' }
            if (right === section) return { index, side: 'right' }
            if (center === section) return { index, side: 'center' }
        }
    }
    async goToSpread(index, side, reason) {
        if (index < 0 || index > this.#spreads.length - 1) return
        if (index === this.#index) {
            this.#side = side
            this.#render(side)
            this.#reportLocation(reason)
            return
        }
        const spread = this.#spreads[index]
        if (spread.center) {
            const index = this.book.sections.indexOf(spread.center)
            const src = await spread.center?.load?.()
            await this.#showSpread({ center: { index, src } })
        } else {
            const indexL = this.book.sections.indexOf(spread.left)
            const indexR = this.book.sections.indexOf(spread.right)
            const srcL = await spread.left?.load?.()
            const srcR = await spread.right?.load?.()
            const left = { index: indexL, src: srcL }
            const right = { index: indexR, src: srcR }
            await this.#showSpread({ left, right, side })
        }
        this.#index = index
        this.#reportLocation(reason)
    }
    async select(target) {
        await this.goTo(target)
        // TODO
    }
    goTo(target) { return this.#enqueue(() => this.#goTo(target)) }
    async #goTo(target) {
        const { book } = this
        const resolved = await target
        const section = book.sections[resolved.index]
        if (!section) return
        const { index, side } = this.getSpreadOf(section)
        await this.goToSpread(index, side)
    }
    async #step(direction) {
        if (this.#spreads[this.#index]?.auxiliary) {
            for (let i = this.index + direction; i >= 0 && i < this.book.sections.length; i += direction) {
                if (this.book.sections[i].linear === 'no') continue
                const target = this.getSpreadOf(this.book.sections[i])
                return this.goToSpread(target.index, target.side, 'page')
            }
            return
        }
        let index = this.#index + direction
        while (this.#spreads[index]?.auxiliary) index += direction
        return this.goToSpread(index, direction > 0 ? this.rtl ? 'right' : 'left' : this.rtl ? 'left' : 'right', 'page')
    }
    next() { return this.#enqueue(() => this.#next()) }
    async #next() {
        const s = this.rtl ? this.#goLeft() : this.#goRight()
        if (s) this.#reportLocation('page')
        else return this.#step(1)
    }
    prev() { return this.#enqueue(() => this.#prev()) }
    async #prev() {
        const s = this.rtl ? this.#goRight() : this.#goLeft()
        if (s) this.#reportLocation('page')
        else return this.#step(-1)
    }
    getContents() {
        return Array.from(this.#root.querySelectorAll('iframe'), frame => ({
            doc: frame.contentDocument,
            index: this.#frameIndexes.get(frame),
        })).filter(content => content.index >= 0 && content.doc.defaultView.frameElement.getBoundingClientRect().width > 0)
    }
    destroy() {
        this.#disposed = true
        this.#loadAbort.abort()
        this.#observer.unobserve(this)
    }
}

customElements.define('foliate-fxl', FixedLayout)
