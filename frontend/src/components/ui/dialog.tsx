"use client"

import * as DialogPrimitive from "@radix-ui/react-dialog"
import * as React from "react"

import { XIcon } from "lucide-react"
import { guardCloseAutoFocus } from "@/lib/close-auto-focus-guard"
import { cn } from "@/lib/utils"

function Dialog({ ...props }: React.ComponentProps<typeof DialogPrimitive.Root>) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />
}

function DialogTrigger({ ...props }: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />
}

function DialogPortal({ ...props }: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />
}

function DialogClose({ ...props }: React.ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />
}

function DialogOverlay({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Overlay>) {
  return (
    <DialogPrimitive.Overlay
      data-slot="dialog-overlay"
      className={cn(
        "data-[state=open]:animate-in data-[state=open]:fade-in-0 fixed inset-0 z-50 bg-overlay",
        className,
      )}
      {...props}
    />
  )
}

/**
 * Radix only hands focus back to a `DialogTrigger`. A dialog opened from state (`open={...}`) has
 * none, so closing it left keyboard users on `<body>`: this remembers what had focus when the content
 * mounted and returns there. The element is read during render, before any `autoFocus` field runs.
 */
function ReturnFocusContent({
  onCloseAutoFocus,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content>) {
  const [opener] = React.useState(() => document.activeElement)

  return (
    <DialogPrimitive.Content
      {...props}
      onCloseAutoFocus={(event) => {
        // Also prevents the event when something else already took focus: never steal it back.
        guardCloseAutoFocus(event, onCloseAutoFocus)
        if (event.defaultPrevented) return
        if (opener instanceof HTMLElement && opener !== document.body && opener.isConnected) {
          event.preventDefault()
          opener.focus()
        }
      }}
    />
  )
}

/**
 * Did the caller set any max-width of their own, at any breakpoint?
 *
 * Deliberately a presence test rather than a merge: knowing that a caller HAS an opinion is enough
 * to stand down, and it avoids re-implementing breakpoint precedence that Tailwind already owns.
 */
function hasOwnMaxWidth(className?: string): boolean {
  return /(?:^|\s)(?:(?:sm|md|lg|xl|2xl):)?max-w-/.test(className ?? "")
}

function DialogContent({
  className,
  children,
  showCloseButton = true,
  dataCy,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & {
  showCloseButton?: boolean
  dataCy?: string
}) {
  return (
    <DialogPortal data-slot="dialog-portal">
      <DialogOverlay />
      <ReturnFocusContent
        data-slot="dialog-content"
        data-cy={dataCy}
        className={cn(
          "bg-popover data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-[0.97] data-[state=open]:duration-150 fixed top-[50%] start-[50%] z-50 grid w-full max-w-[calc(100%-2rem)] translate-x-[-50%] translate-y-[-50%] gap-4 rounded-lg p-6 shadow-pop overflow-y-auto max-h-screen",
          // The default width, applied ONLY when the caller has not asked for one.
          //
          // It used to sit in the string above, and it silently won every argument. `cn()` is
          // twMerge, and twMerge only de-duplicates within the SAME modifier: `sm:max-w-lg` is not
          // cancelled by `max-w-[95vw]` (no prefix) or by `lg:max-w-3xl` (a different one). So a
          // dialog asking to be wide got 512px anywhere between 640px and 1024px — the whole
          // laptop range — and its content overflowed the cards inside it.
          //
          // 23 of the 37 dialogs in this app were in that state. Someone had already hit it and
          // worked around it in exactly one place, with `!max-w-6xl`; an `!important` to beat your
          // own base class is the symptom, not the fix.
          !hasOwnMaxWidth(className) && "sm:max-w-lg",
          className,
        )}
        {...props}
      >
        {children}
        {showCloseButton && (
          <DialogPrimitive.Close
            data-slot="dialog-close"
            className="focus-ring data-[state=open]:text-muted-foreground absolute top-4 end-4 grid size-8 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground disabled:pointer-events-none [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4"
          >
            <XIcon />
            <span className="sr-only">Close</span>
          </DialogPrimitive.Close>
        )}
      </ReturnFocusContent>
    </DialogPortal>
  )
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      className={cn("flex flex-col gap-2 text-center sm:text-start", className)}
      {...props}
    />
  )
}

function DialogFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn("flex flex-col-reverse gap-2 sm:flex-row sm:justify-end", className)}
      {...props}
    />
  )
}

function DialogTitle({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn("font-heading text-[22px] leading-tight font-medium tracking-[-0.01em]", className)}
      {...props}
    />
  )
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn("text-muted-foreground text-sm", className)}
      {...props}
    />
  )
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
}
