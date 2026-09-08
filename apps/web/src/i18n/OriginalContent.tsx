import { createElement, type HTMLAttributes, type ReactNode } from "react"

interface OriginalContentProps extends HTMLAttributes<HTMLElement> {
  as?: "span" | "div"
  children: ReactNode
}

export function OriginalContent({ as = "span", children, ...props }: OriginalContentProps) {
  return createElement(as, { ...props, "data-original-language": "true" }, children)
}
