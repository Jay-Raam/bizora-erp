"use client"

import { useRef } from "react"
import { useMutation } from "@tanstack/react-query"
import { ImageUpIcon } from "lucide-react"
import { toast } from "sonner"
import { ConfirmButton } from "@/components/common/confirm-button"
import { SubmitButton } from "@/components/common/submit-button"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item"
import { Input } from "@/components/ui/input"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { RemoveImageDocument } from "@/graphql/generated/graphql"
import { messageOf } from "@/lib/api"
import { imageAddress, uploadImage } from "@/lib/images"
import { useChange, useRefresh } from "@/lib/use-change"
import {
  IMAGE_TYPES,
  IMAGES,
  LARGEST_IMAGE,
  type ImageFacts,
  type ImageKind,
} from "@/shared/documents/branding"

/** One picture of the company: how it looks now, and buttons to change or remove it. */
export function ImageField({
  kind,
  image,
  onSaved,
}: {
  kind: ImageKind
  image: ImageFacts | undefined
  onSaved?: () => void
}) {
  const { organisation, settings } = useWorkspace()
  const { at } = settings
  const refresh = useRefresh()
  const input = useRef<HTMLInputElement>(null)
  const { label, hint } = IMAGES[kind]
  const remove = useChange(RemoveImageDocument, `${label} removed`)
  const upload = useMutation({
    mutationFn: (file: File) => {
      if (file.size > LARGEST_IMAGE) throw new Error("large")
      return uploadImage({ organisation: organisation.slug, kind, file })
    },
    onSuccess: async () => {
      toast.success(`${label} saved`)
      await refresh()
      onSaved?.()
    },
    onError: (error) =>
      toast.error(
        error.message === "large" ? "A picture can have 2 MB at most." : messageOf(error)
      ),
  })

  return (
    <Item variant="outline" className="items-start">
      <ItemMedia className="flex h-20 w-32 items-center justify-center rounded-md border bg-white p-2">
        {image ? (
          // Comes from our own address with a check of the right, which next/image cannot pass on.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={imageAddress(organisation.slug, kind, image.version)}
            alt={label}
            className="max-h-full max-w-full object-contain"
          />
        ) : (
          <ImageUpIcon className="size-6 text-neutral-400" aria-hidden />
        )}
      </ItemMedia>
      <ItemContent className="min-w-40">
        <ItemTitle>{label}</ItemTitle>
        <ItemDescription className="line-clamp-none">{hint}</ItemDescription>
      </ItemContent>
      <ItemActions>
        <Input
          ref={input}
          type="file"
          accept={IMAGE_TYPES.join(",")}
          aria-label={`Choose a picture: ${label}`}
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0]
            // So that the same file can be chosen again after a problem.
            event.target.value = ""
            if (file) upload.mutate(file)
          }}
        />
        <SubmitButton
          type="button"
          variant="outline"
          size="sm"
          pending={upload.isPending}
          disabled={upload.isPending}
          onClick={() => input.current?.click()}
        >
          {image ? "Replace" : "Upload"}
        </SubmitButton>
        {image && (
          <ConfirmButton
            label="Remove"
            title={`Remove the ${label.toLowerCase()}?`}
            description="Papers that were already saved keep it. New ones go without."
            confirmLabel="Remove"
            disabled={remove.isPending}
            onConfirm={() => remove.mutate({ at, kind })}
          />
        )}
      </ItemActions>
    </Item>
  )
}
