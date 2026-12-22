// Finds and replaces image lines in a compose file as text, so comments and layout survive.

const IMAGE = /^(\s*(?:-\s+)?image:\s*)(["']?)([^"'\s#]+)\2(\s*(?:#.*)?)$/

/** @returns {{ line: number, service: string, image: string }[]} */
export function imagesIn(/** @type {string} */ compose) {
  const lines = compose.split('\n')
  return lines.flatMap((text, line) => {
    const match = IMAGE.exec(text)
    if (!match) return []
    // The service is the nearest key above with less indentation.
    const indent = text.search(/\S/)
    let service = ''
    for (let above = line - 1; above >= 0 && !service; above--) {
      const key = /^(\s*)["']?([\w.-]+)["']?:\s*(?:#.*)?$/.exec(lines[above])
      if (key && key[1].length < indent) service = key[2]
    }
    return [{ line, service: service || 'Image', image: match[3] }]
  })
}

export function withImage(/** @type {string} */ compose, /** @type {number} */ line, /** @type {string} */ image) {
  const lines = compose.split('\n')
  lines[line] = lines[line].replace(IMAGE, (_, start, quote, _old, end) => start + quote + image + quote + end)
  return lines.join('\n')
}
