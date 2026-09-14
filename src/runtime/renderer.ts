import type { JSX } from 'solid-js';
import { createRenderer } from 'solid-js/universal';

// No template.content, cloneNode, innerHTML or delegated event dependencies.
export function setProperty(
  node: Node,
  name: string,
  value: unknown,
  previous?: unknown,
) {
  const element = node as HTMLElement;
  if (name === 'ref') return;
  if (name === 'innerHTML')
    throw new Error('Use JSX children instead of innerHTML.');
  if (name.startsWith('on')) {
    const type = name.startsWith('on:')
      ? name.slice(3)
      : name.slice(2).toLowerCase();
    const listeners =
      eventListeners.get(node) ?? new Map<string, EventListener>();
    const old = listeners.get(type);
    if (old) element.removeEventListener(type, old);
    listeners.delete(type);
    if (value) {
      const listener: EventListener = Array.isArray(value)
        ? (event) => value[0](value[1], event)
        : (value as EventListener);
      element.addEventListener(type, listener);
      listeners.set(type, listener);
    }
    eventListeners.set(node, listeners);
  } else if (name === 'style') {
    if (typeof value === 'string') {
      element.style.cssText = value;
      return;
    }
    if (typeof previous === 'string') element.style.cssText = '';
    const before = typeof previous === 'object' && previous ? previous : {};
    const after = typeof value === 'object' && value ? value : {};
    for (const key of Object.keys(before))
      if (!(key in after)) element.style.removeProperty(key);
    for (const [key, val] of Object.entries(after))
      element.style.setProperty(key, val == null ? '' : String(val));
  } else if (name === 'classList') {
    const before = (previous ?? {}) as Record<string, boolean>;
    const after = (value ?? {}) as Record<string, boolean>;
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)]))
      element.classList.toggle(key, !!after[key]);
  } else if (['value', 'checked', 'disabled', 'selected'].includes(name)) {
    Reflect.set(element, name, value ?? (name === 'value' ? '' : false));
  } else {
    const attribute =
      name === 'className' ? 'class' : name === 'htmlFor' ? 'for' : name;
    if (value == null || (value === false && !attribute.startsWith('aria-')))
      element.removeAttribute(attribute);
    else
      element.setAttribute(
        attribute,
        value === true && !attribute.startsWith('aria-') ? '' : String(value),
      );
  }
}
const eventListeners = new WeakMap<Node, Map<string, EventListener>>();
export const {
  render: renderNode,
  effect,
  memo,
  createComponent,
  createElement,
  createTextNode,
  insertNode,
  insert,
  spread,
  setProp,
  mergeProps,
  use,
} = createRenderer<Node>({
  createElement: (tag) => document.createElement(tag),
  createTextNode: (value) => document.createTextNode(value),
  replaceText: (node, value) => {
    (node as Text).data = value;
  },
  setProperty,
  insertNode: (parent, node, anchor) => {
    parent.insertBefore(node, anchor ?? null);
  },
  isTextNode: (node) => node.nodeType === 3,
  removeNode: (parent, node) => {
    parent.removeChild(node);
  },
  getParentNode: (node) => node.parentNode ?? undefined,
  getFirstChild: (node) => node.firstChild ?? undefined,
  getNextSibling: (node) => node.nextSibling ?? undefined,
});
export {
  ErrorBoundary,
  For,
  Index,
  Match,
  Show,
  Suspense,
  SuspenseList,
  Switch,
} from 'solid-js';

// Solid JSX types include strings and arrays; the universal runtime inserts these too.
export function render(view: () => JSX.Element, root: Node) {
  return renderNode(view as () => Node, root);
}
