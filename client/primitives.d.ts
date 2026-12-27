declare module '*.svg' {
  const dataUrl: string
  export default dataUrl
}

/** Public subset of @deepseek-ai/dsh-client-ui-primitives in the 0.3.0-rc.4 runtime. */
declare module '@deepseek-ai/dsh-client-ui-primitives' {
  import type { ButtonHTMLAttributes, ComponentType, InputHTMLAttributes, ReactElement, ReactNode, Ref } from 'react'
  type Icon = ComponentType<{ size?: number; className?: string }>
  export const IconBranchOutlineRegular: Icon
  export const IconCheckOutlineRegular: Icon
  export const IconCheckCircleOutlineRegular: Icon
  export const IconChevronDownOutlineRegular: Icon
  export const IconChevronLeftOutlineRegular: Icon
  export const IconChevronRightOutlineRegular: Icon
  export const IconCloseOutlineRegular: Icon
  export const IconCopyOutlineRegular: Icon
  export const IconEditOutlineRegular: Icon
  export const IconEllipsisOutlineRegular: Icon
  export const IconFilesDiffOutlineRegular: Icon
  export const IconFolderCloseRegular: Icon
  export const IconGlobeOutlineRegular: Icon
  export const IconLinkOutlineRegular: Icon
  export const IconLoadingOutlineRegular: Icon
  export const IconNewChatOutlineRegular: Icon
  export const IconPlusOutlineRegular: Icon
  export const IconRefreshOutlineRegular: Icon
  export const IconRightUpOutlineRegular: Icon
  export const IconSearchOutlineRegular: Icon
  export const IconSlidersTwoOutlineRegular: Icon
  export const IconUserOutlineRegular: Icon
  export const IconWarningOutlineRegular: Icon
  export const ReferenceChip: ComponentType<{ appearance: 'file'; title: string; label: string; onActivate?(): void }>
  export const UserTextRun: ComponentType<{ text: string }>
  export const Tag: ComponentType<{ tone?: 'neutral' | 'outline' | 'quiet'; children?: ReactNode }>
  export const IconTerminalOutlineRegular: Icon
  export const IconContextInjectionOutlineRegular: Icon
  export const Button: ComponentType<ButtonHTMLAttributes<HTMLButtonElement> & {
    ref?: Ref<HTMLButtonElement>
    variant?: 'primary' | 'ghost' | 'outline' | 'toolbar'
    size?: 'md' | 'sm'
    icon?: ReactNode
  }>
  export const Input: ComponentType<InputHTMLAttributes<HTMLInputElement> & {
    icon?: ReactNode; ref?: Ref<HTMLInputElement>
  }>
  export const Checkbox: ComponentType<{
    checked: boolean; disabled?: boolean; label: string; onChange(next: boolean): void
  }>
  export const Menu: ComponentType<{
    open: boolean
    anchor: ReactNode
    children?: ReactNode
    maxVisibleRows?: number
    items?: readonly ({ id: string; label: ReactNode; icon?: ReactNode; disabled?: boolean; danger?: boolean } | { type: 'separator'; id: string })[]
    onSelect?(id: string): void
    selectedId?: string
    align?: 'start' | 'end'
    portal?: boolean
    autoFocus?: boolean
    onClose(): void
  }>
  export const Tooltip: ComponentType<{
    label: string; side?: 'bottom' | 'top' | 'right' | 'left'; portal?: boolean; delayMs?: number; children: ReactElement
  }>
  export const Modal: ComponentType<{
    open: boolean
    onClose(): void
    title: string
    tone?: 'warning'
    closeLabel: string
    className?: string
    contentClassName?: string
    children?: ReactNode
    description?: string
    footer?: ReactNode
  }>
  export function SegmentedControl<T extends string>(props: {
    id: string; label: string; value: T; options: readonly { value: T; label: string }[]
    onChange(value: T): void; disabled?: boolean; className?: string
  }): ReactElement
  export const MarkdownText: ComponentType<{
    text: string
    variant?: 'body' | 'compact'
    omitHtml?: boolean
    labels: {
      code: { copyLabel: string; copiedLabel: string; toolbarLabels: { codeLabel: string; wrapLabel: string; unwrapLabel: string } }
      footnotes: string
    }
  }>
  export const Toast: ComponentType<{text: string; tone?: 'success'; onDone(): void}>
  export function writeClipboard(text: string): Promise<boolean>
}
