import { children, get, type NodeRef } from '../container/package.js'
import type { Images, PictureBullet } from '../drawing/images.js'
import type { Theme } from '../drawing/style.js'
import { paragraphProperties } from '../drawing/typography.js'

// Pictures need their aspect ratios before measuring a paragraph. Only
// prepare the chosen marker for levels that occur in visible text bodies.
export function pictureBullets(images: Images, theme: Theme, parts: NodeRef[]) {
  if (!parts.some((p) => p?.getElementsByTagNameNS('*', 'buBlip')[0])) return
  const bullets = new Map<Element, PictureBullet | undefined>()
  theme.bullets = bullets
  const load = images.bulletLoader(theme)
  return async (bodies: NodeRef[], styles: NodeRef[], presentation: boolean) => {
    const lists = [...bodies.map((b) => get(b, 'lstStyle')), ...styles]
    for (const para of children(bodies[0], 'p')) {
      const { bullet } = paragraphProperties(para, lists, presentation)
      if (bullet?.localName !== 'buBlip' || bullets.has(bullet)) continue
      bullets.set(bullet, await load(bullet))
    }
  }
}
