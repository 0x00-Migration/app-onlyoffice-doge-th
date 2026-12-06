// What the editors expect of a browser and this runtime does not provide, given here before they run.
// It is the first script of an editor page (see the patch of the editors' pages in vendor/patches).
(function () {
  // An element's attributes by name. The editors read the value of a button or of a menu item through
  // the element's attribute map — `event.currentTarget.attributes['result'].value` in every dialog,
  // `attributes['format']` in the lists of file formats, and so on, close to three hundred times. A
  // browser answers a name on that map; this runtime's map answers only getNamedItem(). Without this,
  // such a button throws before it does its work, and a dialog cannot even be closed.
  const described = Object.getOwnPropertyDescriptor(Element.prototype, 'attributes')
  if (!described || !described.get) return
  const named = new WeakMap()
  function byName(attributes) {
    let proxy = named.get(attributes)
    if (!proxy) {
      proxy = new Proxy(attributes, {
        get(map, name) {
          if (typeof name === 'string') {
            const attribute = map.getNamedItem(name)
            if (attribute !== null) return attribute
          }
          const member = Reflect.get(map, name, map)
          return typeof member === 'function' ? member.bind(map) : member
        },
        has(map, name) {
          return (typeof name === 'string' && map.getNamedItem(name) !== null) || Reflect.has(map, name)
        },
        set(map, name, value) {
          if (typeof name === 'string' && value instanceof Attr) {
            map.setNamedItem(value)
            return true
          }
          return Reflect.set(map, name, value, map)
        },
      })
      named.set(attributes, proxy)
    }
    return proxy
  }
  Object.defineProperty(Element.prototype, 'attributes', {
    configurable: described.configurable,
    enumerable: described.enumerable,
    get() {
      return byName(described.get.call(this))
    },
  })
})()
