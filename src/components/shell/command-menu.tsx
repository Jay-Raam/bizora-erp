"use client"

import { useEffect } from "react"
import { useRouter } from "next/navigation"
import { useTheme } from "next-themes"
import {
  LayersIcon,
  MoonIcon,
  PlusIcon,
  SearchIcon,
  StoreIcon,
  SunIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command"
import { Kbd } from "@/components/ui/kbd"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { ALL_BRANCHES } from "@/features/workspace/workspace-data"
import { useCommandMenu } from "@/stores/command-menu"
import { pagesOf } from "./navigation"
import { useNavigation } from "./use-navigation"

export function CommandMenuButton() {
  const setOpen = useCommandMenu((store) => store.setOpen)
  return (
    <>
      <Button
        variant="outline"
        className="hidden w-56 justify-between font-normal text-muted-foreground md:flex"
        onClick={() => setOpen(true)}
      >
        <span className="flex items-center gap-2">
          <SearchIcon /> Search or jump to
        </span>
        <Kbd>Ctrl K</Kbd>
      </Button>
      <Button
        variant="ghost"
        size="icon"
        className="md:hidden"
        aria-label="Search or jump to"
        onClick={() => setOpen(true)}
      >
        <SearchIcon />
      </Button>
    </>
  )
}

export function CommandMenu() {
  const router = useRouter()
  const navigation = useNavigation()
  const { setTheme } = useTheme()
  const { open, setOpen } = useCommandMenu()
  const { basePath, organisation, openBranches, can } = useWorkspace()

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key.toLowerCase() === "k" && (event.ctrlKey || event.metaKey)) {
        event.preventDefault()
        setOpen(!useCommandMenu.getState().open)
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [setOpen])

  function run(action: () => void) {
    setOpen(false)
    action()
  }

  return (
    <CommandDialog
      open={open}
      onOpenChange={setOpen}
      title="Search or jump to"
      description="Find a page or an action"
    >
      <Command>
        <CommandInput placeholder="Type a page or action" />
        <CommandList>
          <CommandEmpty>Nothing matches. Try a shorter word.</CommandEmpty>
          {can("invoice.add") && (
            <CommandGroup heading="Create">
              <CommandItem
                onSelect={() => run(() => router.push(`${basePath}/sales/invoices/new`))}
              >
                <PlusIcon /> New invoice
              </CommandItem>
            </CommandGroup>
          )}
          <CommandGroup heading="Go to">
            {pagesOf(navigation).map((page) => (
              <CommandItem
                key={page.path}
                value={`${page.title} ${page.section ?? ""}`}
                onSelect={() => run(() => router.push(basePath + page.path))}
              >
                <page.icon /> {page.title}
              </CommandItem>
            ))}
          </CommandGroup>
          <CommandGroup heading="Switch branch">
            {openBranches.map((branch) => (
              <CommandItem
                key={branch.slug}
                value={`Switch branch ${branch.name}`}
                onSelect={() =>
                  run(() => router.push(`/o/${organisation.slug}/b/${branch.slug}`))
                }
              >
                <StoreIcon /> {branch.name}
              </CommandItem>
            ))}
            {openBranches.length > 1 && (
              <CommandItem
                value="Switch branch all my branches"
                onSelect={() =>
                  run(() => router.push(`/o/${organisation.slug}/b/${ALL_BRANCHES}`))
                }
              >
                <LayersIcon /> All my branches
              </CommandItem>
            )}
          </CommandGroup>
          <CommandGroup heading="Theme">
            <CommandItem onSelect={() => run(() => setTheme("light"))}>
              <SunIcon /> Light theme
            </CommandItem>
            <CommandItem onSelect={() => run(() => setTheme("dark"))}>
              <MoonIcon /> Dark theme
            </CommandItem>
          </CommandGroup>
        </CommandList>
      </Command>
    </CommandDialog>
  )
}
