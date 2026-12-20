import * as React from "react"
import { cn } from "cn"

type TableVariant = { variant?: "default" | "comparison" | "ledger" }

function Table({ className, variant = "default", ...props }: React.ComponentProps<"table"> & TableVariant) {
  return (
    <div
      data-slot="table-container"
      className={cn("relative w-full", variant === "default" ? "overflow-x-auto" : "overflow-visible")}
    >
      <table
        data-slot="table"
        className={cn("w-full caption-bottom text-sm", className)}
        {...props}
      />
    </div>
  )
}

function TableHeader({ className, ...props }: React.ComponentProps<"thead">) {
  return (
    <thead
      data-slot="table-header"
      className={cn("[&_tr]:border-b", className)}
      {...props}
    />
  )
}

function TableBody({ className, ...props }: React.ComponentProps<"tbody">) {
  return (
    <tbody
      data-slot="table-body"
      className={cn("[&_tr:last-child]:border-0", className)}
      {...props}
    />
  )
}

function TableFooter({ className, ...props }: React.ComponentProps<"tfoot">) {
  return (
    <tfoot
      data-slot="table-footer"
      className={cn(
        "border-t bg-muted/50 font-medium [&>tr]:last:border-b-0",
        className
      )}
      {...props}
    />
  )
}

function TableRow({ className, variant = "default", ...props }: React.ComponentProps<"tr"> & TableVariant) {
  return (
    <tr
      data-slot="table-row"
      className={cn(
        "border-b transition-colors has-aria-expanded:bg-muted/50 data-[state=selected]:bg-muted",
        variant === "default" && "hover:bg-muted/50",
        className
      )}
      {...props}
    />
  )
}

function TableHead({ className, variant = "default", ...props }: React.ComponentProps<"th"> & TableVariant) {
  return (
    <th
      data-slot="table-head"
      className={cn(
        "h-10 px-2 text-left align-middle font-medium whitespace-nowrap text-foreground [&:has([role=checkbox])]:pr-0",
        variant !== "default" && "h-auto whitespace-normal px-3 py-3 align-top",
        className
      )}
      {...props}
    />
  )
}

function TableCell({ className, variant = "default", ...props }: React.ComponentProps<"td"> & TableVariant) {
  return (
    <td
      data-slot="table-cell"
      className={cn(
        "p-2 align-middle whitespace-nowrap [&:has([role=checkbox])]:pr-0",
        variant !== "default" && "whitespace-normal px-3 py-3 align-top",
        className
      )}
      {...props}
    />
  )
}

function TableCaption({
  className,
  ...props
}: React.ComponentProps<"caption">) {
  return (
    <caption
      data-slot="table-caption"
      className={cn("mt-4 text-sm text-muted-foreground", className)}
      {...props}
    />
  )
}

export {
  Table,
  TableHeader,
  TableBody,
  TableFooter,
  TableHead,
  TableRow,
  TableCell,
  TableCaption,
}
