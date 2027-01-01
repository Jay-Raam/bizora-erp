import "server-only"
import { z } from "zod"
import {
  aboutSchema,
  adminKeySchema,
  availabilitySchema,
  newDeviceSchema,
  newPinSchema,
  pinProofSchema,
  sharedKeysSchema,
  newChatKeySchema,
  newMessageSchema,
  groupNameSchema,
  groupPeopleSchema,
  meetingPeople,
  meetingSchema,
  openingReasonSchema,
  sealedAgainSchema,
  type ChatNote,
} from "@/shared/chat/chat.schema"
import { REPORT_REASONS, stopDaysSchema, wordRulesSchema } from "@/shared/chat/reports"
import { LARGEST_CHAT_FILE, SEAL_BYTES } from "@/shared/chat/files"
import { allow } from "../../graphql/access-rules"
import { builder, check, PlaceInput } from "../../graphql/builder"
import { inside } from "../../graphql/context"
import * as service from "./chat.service"
import * as community from "./community.service"
import * as files from "./files.service"
import * as groups from "./groups.service"
import * as keys from "./keys.service"
import * as meetings from "./meetings.service"
import * as profiles from "./profiles.service"
import * as rooms from "./rooms.service"
import * as superAdmin from "./super-admin.service"
import * as words from "./words.service"

type Home = Awaited<ReturnType<typeof service.loadHome>>
type Chat = Awaited<ReturnType<typeof service.loadChat>>
type AdminKey = Awaited<ReturnType<typeof superAdmin.listAdminKeys>>[number]
type Opened = Awaited<ReturnType<typeof superAdmin.readAsAdmin>>
type Overview = Awaited<ReturnType<typeof superAdmin.listAllChats>>[number]

const MyKeysType = builder.objectRef<NonNullable<Home["mine"]>>("MyChatKeys").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    exchangeKey: t.exposeString("exchangeKey"),
    signingKey: t.exposeString("signingKey"),
  }),
})
const PublicAdminKeyType = builder
  .objectRef<NonNullable<Home["adminKey"]>>("ChatAdminKey")
  .implement({
    fields: (t) => ({
      id: t.exposeID("id"),
      exchangeKey: t.exposeString("exchangeKey"),
      isReady: t.boolean({
        description: "False for one of before, which the owner replaces.",
        resolve: ({ ownerKeysId }) => ownerKeysId !== null,
      }),
    }),
  })
const PinType = builder.objectRef<NonNullable<Home["pin"]>>("ChatPin").implement({
  fields: (t) => ({
    salt: t.exposeString("salt"),
    locksAll: t.exposeBoolean("locksAll"),
  }),
})
const LockedAdminKeyType = builder.objectRef<AdminKey>("LockedChatAdminKey").implement({
  description: "Only for the owner. Useless without their own keys.",
  fields: (t) => ({
    id: t.exposeID("id"),
    exchangeKey: t.exposeString("exchangeKey"),
    ownerKeysId: t.exposeID("ownerKeysId"),
    sealed: t.exposeString("sealed"),
    createdAt: t.expose("createdAt", { type: "DateTime" }),
  }),
})
const PersonType = builder.objectRef<NonNullable<Home["me"]>>("ChatPerson").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    name: t.exposeString("name"),
    ready: t.exposeBoolean("ready", {
      description:
        "Has opened Bizora since there is a chat, so messages can be sealed for them.",
    }),
    seenAt: t.expose("seenAt", { type: "DateTime", nullable: true }),
    online: t.exposeBoolean("online"),
    about: t.exposeString("about"),
    photo: t.exposeID("photo", {
      nullable: true,
      description: "Its version, for the address. Empty without a photo.",
    }),
    job: t.exposeString("job"),
    department: t.exposeString("department"),
    branch: t.exposeString("branch"),
    availability: t.exposeString("availability"),
    availableAgain: t.expose("availableAgain", { type: "DateTime", nullable: true }),
  }),
})
const NoteType = builder.objectRef<ChatNote>("ChatNote").implement({
  description: "What happened to a group.",
  fields: (t) => ({
    kind: t.exposeString("kind"),
    person: t.id({ nullable: true, resolve: ({ person }) => person ?? null }),
    name: t.string({ nullable: true, resolve: ({ name }) => name ?? null }),
    at: t.string({ nullable: true, resolve: ({ at }) => at ?? null }),
  }),
})
const MessageType = builder.objectRef<Chat["messages"][number]>("ChatMessage").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    note: t.expose("note", { type: NoteType, nullable: true }),
    version: t.exposeInt("version", { nullable: true }),
    senderId: t.exposeID("senderId"),
    senderKeysId: t.exposeID("senderKeysId", { nullable: true }),
    signingKey: t.exposeString("signingKey", { nullable: true }),
    editedAt: t.expose("editedAt", { type: "DateTime", nullable: true }),
    clientId: t.exposeID("clientId"),
    sealed: t.exposeString("sealed", {
      nullable: true,
      description: "Encrypted. Empty once deleted.",
    }),
    sentAt: t.expose("sentAt", { type: "DateTime" }),
  }),
})
const KeyType = builder.objectRef<Chat["keys"][number]>("ChatKey").implement({
  fields: (t) => ({
    version: t.exposeInt("version"),
    keysId: t.exposeID("keysId"),
    sealed: t.exposeString("sealed"),
    makerSigningKey: t.exposeString("makerSigningKey"),
  }),
})
const EntryType = builder.objectRef<Home["chats"][number]>("ChatEntry").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    kind: t.exposeString("kind"),
    personId: t.exposeID("personId", { nullable: true }),
    isNew: t.exposeBoolean("isNew", {
      description: "Nothing was written since this person came in.",
    }),
    pinned: t.exposeBoolean("pinned"),
    muted: t.exposeBoolean("muted"),
    locked: t.exposeBoolean("locked"),
    name: t.exposeString("name"),
    unread: t.exposeInt("unread"),
    last: t.expose("last", { type: MessageType }),
    key: t.expose("key", { type: KeyType, nullable: true }),
  }),
})
const StatusType = builder.objectRef<Home["statuses"][number]>("ChatStatus").implement({
  description: "What one person shows of the last day.",
  fields: (t) => ({
    chatId: t.exposeID("chatId"),
    personId: t.exposeID("personId"),
    posts: t.exposeInt("posts"),
    unseen: t.exposeInt("unseen"),
    lastAt: t.expose("lastAt", { type: "DateTime" }),
  }),
})
const MeetingType = builder.objectRef<Home["meetings"][number]>("ChatMeeting").implement({
  fields: (t) => ({
    chatId: t.exposeID("chatId"),
    startsAt: t.expose("startsAt", { type: "DateTime" }),
    minutes: t.exposeInt("minutes"),
    isOpen: t.exposeBoolean("isOpen", {
      description: "Anybody in the company who has the link may come in.",
    }),
    isCancelled: t.exposeBoolean("isCancelled"),
  }),
})
const WordRulesType = builder.objectRef<Home["wordRules"]>("ChatWordRules").implement({
  fields: (t) => ({
    isOn: t.exposeBoolean("isOn"),
    usesStarter: t.exposeBoolean("usesStarter"),
    words: t.exposeStringList("words"),
  }),
})
const HomeType = builder.objectRef<Home>("ChatHome").implement({
  fields: (t) => ({
    isOwner: t.exposeBoolean("isOwner"),
    maySendFiles: t.exposeBoolean("maySendFiles"),
    hasRooms: t.exposeBoolean("hasRooms", { description: "Calls of several people." }),
    isDemo: t.exposeBoolean("isDemo", { description: "A login that strangers share." }),
    adminKey: t.expose("adminKey", { type: PublicAdminKeyType, nullable: true }),
    mine: t.expose("mine", { type: MyKeysType, nullable: true }),
    pin: t.expose("pin", { type: PinType, nullable: true }),
    wordRules: t.expose("wordRules", { type: WordRulesType }),
    stoppedUntil: t.expose("stoppedUntil", { type: "DateTime", nullable: true }),
    reports: t.exposeInt("reports", {
      description: "How many messages wait for the owner. Zero for everybody else.",
    }),
    me: t.expose("me", { type: PersonType, nullable: true }),
    people: t.expose("people", { type: [PersonType] }),
    chats: t.expose("chats", { type: [EntryType] }),
    statuses: t.expose("statuses", { type: [StatusType] }),
    hasCommunity: t.exposeBoolean("hasCommunity"),
    meetings: t.expose("meetings", { type: [MeetingType] }),
  }),
})
const ReceiverType = builder
  .objectRef<Chat["receivers"][number]>("ChatReceiver")
  .implement({
    fields: (t) => ({
      userId: t.exposeID("userId"),
      keysId: t.exposeID("keysId"),
      exchangeKey: t.exposeString("exchangeKey"),
      signingKey: t.exposeString("signingKey"),
    }),
  })
const ReactionType = builder
  .objectRef<Chat["reactions"][number]>("ChatReaction")
  .implement({
    fields: (t) => ({
      messageId: t.exposeID("messageId"),
      userId: t.exposeID("userId"),
      keysId: t.exposeID("keysId"),
      version: t.exposeInt("version"),
      sealed: t.exposeString("sealed"),
      signingKey: t.exposeString("signingKey"),
    }),
  })
const MemberType = builder.objectRef<Chat["members"][number]>("ChatMember").implement({
  description: "A person in the chat, and how far the messages got with them.",
  fields: (t) => ({
    userId: t.exposeID("userId"),
    isAdmin: t.exposeBoolean("isAdmin"),
    deliveredTo: t.exposeID("deliveredTo", { nullable: true }),
    readTo: t.exposeID("readTo", { nullable: true }),
  }),
})
const ChatType = builder.objectRef<Chat>("Chat").implement({
  fields: (t) => ({
    messages: t.expose("messages", { type: [MessageType] }),
    hasMore: t.exposeBoolean("hasMore"),
    keys: t.expose("keys", { type: [KeyType] }),
    version: t.exposeInt("version"),
    myKeysId: t.exposeID("myKeysId", { nullable: true }),
    keyFits: t.exposeBoolean("keyFits", {
      description: "False when a new key is needed before the next message.",
    }),
    receivers: t.expose("receivers", { type: [ReceiverType] }),
    members: t.expose("members", { type: [MemberType] }),
    reactions: t.expose("reactions", { type: [ReactionType] }),
    iAmAdmin: t.exposeBoolean("iAmAdmin"),
    mayWrite: t.exposeBoolean("mayWrite"),
  }),
})
const OverviewType = builder.objectRef<Overview>("ChatOverview").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    name: t.exposeString("name", { description: "Of a group. Empty for two people." }),
    people: t.exposeStringList("people"),
    messages: t.exposeInt("messages"),
    lastAt: t.expose("lastAt", { type: "DateTime" }),
  }),
})
const OpenedKeyType = builder
  .objectRef<Opened["keys"][number]>("OpenedChatKey")
  .implement({
    fields: (t) => ({
      version: t.exposeInt("version"),
      adminKeyId: t.exposeID("adminKeyId"),
      sealed: t.exposeString("sealed"),
      makerSigningKey: t.exposeString("makerSigningKey"),
    }),
  })
const OpenedPersonType = builder
  .objectRef<Opened["people"][number]>("OpenedChatPerson")
  .implement({
    fields: (t) => ({ id: t.exposeID("id"), name: t.exposeString("name") }),
  })
const OpenedType = builder.objectRef<Opened>("OpenedChat").implement({
  fields: (t) => ({
    messages: t.expose("messages", { type: [MessageType] }),
    hasMore: t.exposeBoolean("hasMore"),
    people: t.expose("people", { type: [OpenedPersonType] }),
    keys: t.expose("keys", { type: [OpenedKeyType] }),
  }),
})

type Line = NonNullable<ReturnType<typeof service.openLine>>
const LineType = builder.objectRef<Line>("ChatLine").implement({
  fields: (t) => ({
    url: t.exposeString("url"),
    ticket: t.exposeString("ticket"),
    me: t.exposeID("me"),
  }),
})

type Report = Awaited<ReturnType<typeof words.listReports>>[number]
const ReportType = builder.objectRef<Report>("ChatReport").implement({
  fields: (t) => ({
    messageId: t.exposeID("messageId"),
    chatId: t.exposeID("chatId"),
    chatName: t.exposeString("chatName", { description: "Empty for two people." }),
    authorId: t.exposeID("authorId"),
    authorName: t.exposeString("authorName"),
    reasons: t.exposeStringList("reasons"),
    reporters: t.exposeStringList("reporters"),
    before: t.exposeInt("before", {
      description: "How many other messages of this person were reported before.",
    }),
    sentAt: t.expose("sentAt", { type: "DateTime" }),
    version: t.exposeInt("version"),
    senderKeysId: t.exposeID("senderKeysId"),
    signingKey: t.exposeString("signingKey"),
    clientId: t.exposeID("clientId"),
    sealed: t.exposeString("sealed"),
    adminKeyId: t.exposeID("adminKeyId"),
    adminSealed: t.exposeString("adminSealed"),
    makerSigningKey: t.exposeString("makerSigningKey"),
  }),
})
type Stop = Awaited<ReturnType<typeof words.listStops>>[number]
const StopType = builder.objectRef<Stop>("ChatStop").implement({
  fields: (t) => ({
    userId: t.exposeID("userId"),
    name: t.exposeString("name"),
    until: t.expose("until", { type: "DateTime" }),
  }),
})
const WordRulesInput = builder.inputType("ChatWordRulesInput", {
  fields: (t) => ({
    isOn: t.boolean({ required: true }),
    usesStarter: t.boolean({ required: true }),
    words: t.stringList({ required: true }),
  }),
})

type FileTicket = Awaited<ReturnType<typeof files.openFile>>
const FileTicketType = builder.objectRef<FileTicket>("ChatFileTicket").implement({
  description:
    "Allows one thing with one encrypted file on the relay, for a few minutes.",
  fields: (t) => ({
    id: t.exposeID("id"),
    address: t.exposeString("address"),
    ticket: t.exposeString("ticket"),
  }),
})

type RoomTicket = Awaited<ReturnType<typeof rooms.joinRoom>>
const RoomTicketType = builder.objectRef<RoomTicket>("ChatRoomTicket").implement({
  description: "Lets this person into one call at LiveKit.",
  fields: (t) => ({
    id: t.exposeID("id"),
    url: t.exposeString("url"),
    ticket: t.exposeString("ticket"),
  }),
})
const RoomType = builder.objectRef<{ id: string; people: number }>("ChatRoom").implement({
  fields: (t) => ({ id: t.exposeID("id"), people: t.exposeInt("people") }),
})

type Invitation = Awaited<ReturnType<typeof meetings.readInvitation>>
const InvitationType = builder.objectRef<Invitation>("MeetingInvitation").implement({
  fields: (t) => ({
    title: t.exposeString("title"),
    startsAt: t.expose("startsAt", { type: "DateTime" }),
    minutes: t.exposeInt("minutes"),
    host: t.exposeString("host"),
  }),
})
const MeetingInput = builder.inputType("MeetingInput", {
  fields: (t) => ({
    title: t.string({ required: true }),
    startsAt: t.field({ type: "DateTime", required: true }),
    minutes: t.int({ required: true }),
    isOpen: t.boolean({ required: true }),
  }),
})

type MyKeys = Awaited<ReturnType<typeof keys.loadKeys>>
const SetType = builder.objectRef<MyKeys["sets"][number]>("ChatKeySet").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    exchangeKey: t.exposeString("exchangeKey"),
    signingKey: t.exposeString("signingKey"),
    isNow: t.exposeBoolean("isNow"),
    sealed: t.exposeString("sealed", {
      nullable: true,
      description: "For the device that asks. Empty when it does not have them.",
    }),
  }),
})
const DeviceType = builder.objectRef<MyKeys["devices"][number]>("ChatDevice").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    exchangeKey: t.exposeString("exchangeKey"),
    name: t.exposeString("name"),
    isPin: t.exposeBoolean("isPin"),
    createdAt: t.expose("createdAt", { type: "DateTime" }),
    keysIds: t.exposeIDList("keysIds", { description: "Which keys it has." }),
  }),
})
const MyKeysOnDevicesType = builder.objectRef<MyKeys>("ChatKeys").implement({
  description: "The keys of the person who asks, and their devices.",
  fields: (t) => ({
    deviceId: t.exposeID("deviceId", { nullable: true }),
    isDemo: t.exposeBoolean("isDemo"),
    needsAdminKey: t.exposeBoolean("needsAdminKey", {
      description: "The device of the owner then makes it, which switches the chat on.",
    }),
    sets: t.expose("sets", { type: [SetType] }),
    devices: t.expose("devices", { type: [DeviceType] }),
  }),
})
type OpenedPin = Awaited<ReturnType<typeof keys.openPin>>
const PinCopyType = builder
  .objectRef<OpenedPin["copies"][number]>("ChatPinCopy")
  .implement({
    fields: (t) => ({ keysId: t.exposeID("keysId"), sealed: t.exposeString("sealed") }),
  })
const OpenedPinType = builder.objectRef<OpenedPin>("OpenedChatPin").implement({
  fields: (t) => ({
    deviceId: t.exposeID("deviceId"),
    exchangeKey: t.exposeString("exchangeKey"),
    backup: t.exposeString("backup"),
    copies: t.expose("copies", { type: [PinCopyType] }),
  }),
})

const DeviceCopyInput = builder.inputType("ChatDeviceCopyInput", {
  fields: (t) => ({
    deviceId: t.id({ required: true }),
    sealed: t.string({ required: true }),
  }),
})
const NewDeviceInput = builder.inputType("NewChatDeviceInput", {
  fields: (t) => ({
    deviceId: t.id({ required: true }),
    deviceKey: t.string({ required: true }),
    exchangeKey: t.string({ required: true }),
    signingKey: t.string({ required: true }),
    copies: t.field({ type: [DeviceCopyInput], required: true }),
  }),
})
const AdminKeyInput = builder.inputType("ChatAdminKeyInput", {
  fields: (t) => ({
    exchangeKey: t.string({ required: true }),
    ownerKeysId: t.id({ required: true }),
    sealed: t.string({ required: true }),
  }),
})
const KeyCopyInput = builder.inputType("ChatKeyCopyInput", {
  fields: (t) => ({
    keysId: t.id({ required: true }),
    sealed: t.string({ required: true }),
  }),
})
const NewPinInput = builder.inputType("NewChatPinInput", {
  fields: (t) => ({
    deviceId: t.id({ required: true }),
    deviceKey: t.string({ required: true }),
    salt: t.string({ required: true }),
    proof: t.string({ required: true }),
    backup: t.string({ required: true }),
    copies: t.field({ type: [KeyCopyInput], required: true }),
  }),
})
const NewKeyInput = builder.inputType("NewChatKeyInput", {
  fields: (t) => ({
    keysId: t.id({ required: true }),
    version: t.int({ required: true }),
    copies: t.field({ type: [KeyCopyInput], required: true }),
    adminKeyId: t.id({ required: true }),
    adminSealed: t.string({ required: true }),
  }),
})
const NewMessageInput = builder.inputType("NewChatMessageInput", {
  fields: (t) => ({
    keysId: t.id({ required: true }),
    clientId: t.id({ required: true }),
    version: t.int({ required: true }),
    sealed: t.string({ required: true }),
    fileId: t.id(),
    roomId: t.id(),
  }),
})

const SealedInput = builder.inputType("SealedAgainInput", {
  fields: (t) => ({
    keysId: t.id({ required: true }),
    version: t.int({ required: true }),
    sealed: t.string({ required: true }),
  }),
})

const id = z.uuid()
const sealedBytes = z
  .int()
  .min(SEAL_BYTES + 1, "The file is empty.")
  .max(LARGEST_CHAT_FILE + SEAL_BYTES, "A file can have 10 MB at most.")
const readBefore = (before: string | null | undefined) =>
  check(id.nullish(), before) ?? null

builder.queryFields((t) => ({
  chatHome: t.field({
    type: HomeType,
    description:
      "The chats of the person. Asking also tells the others that they are here.",
    extensions: allow("member"),
    args: { at: t.arg({ type: PlaceInput, required: true }) },
    resolve: (_, _args, context) => service.loadHome(inside(context)),
  }),
  chatUnread: t.int({
    extensions: allow("member"),
    args: { at: t.arg({ type: PlaceInput, required: true }) },
    resolve: (_, _args, context) => service.countUnread(inside(context)),
  }),
  chatRoom: t.field({
    type: RoomType,
    nullable: true,
    description: "The call that is going on in this chat now.",
    extensions: allow("member"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      chatId: t.arg.id({ required: true }),
    },
    resolve: (_, args, context) =>
      rooms.findRoom(inside(context), check(id, args.chatId)),
  }),
  meetingInvitation: t.field({
    type: InvitationType,
    description:
      "What a link shows to somebody of the company who was not invited by name.",
    extensions: allow("member"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
    },
    resolve: (_, args, context) =>
      meetings.readInvitation(inside(context), check(id, args.id)),
  }),
  chatWordRules: t.field({
    type: WordRulesType,
    extensions: allow("member"),
    args: { at: t.arg({ type: PlaceInput, required: true }) },
    resolve: (_, _args, context) => words.loadWordRules(inside(context)),
  }),
  chatReports: t.field({
    type: [ReportType],
    description: "Only for the owner.",
    extensions: allow("member"),
    args: { at: t.arg({ type: PlaceInput, required: true }) },
    resolve: (_, _args, context) => words.listReports(inside(context)),
  }),
  chatStops: t.field({
    type: [StopType],
    description: "Only for the owner: who may not write now.",
    extensions: allow("member"),
    args: { at: t.arg({ type: PlaceInput, required: true }) },
    resolve: (_, _args, context) => words.listStops(inside(context)),
  }),
  chatFile: t.field({
    type: FileTicketType,
    extensions: allow("member"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
    },
    resolve: (_, args, context) => files.openFile(inside(context), check(id, args.id)),
  }),
  chatSpace: t.field({
    type: "Paise",
    description: "How many bytes the files of the chat take.",
    extensions: allow("member"),
    args: { at: t.arg({ type: PlaceInput, required: true }) },
    resolve: (_, _args, context) => files.spaceUsed(inside(context)),
  }),
  chatLine: t.field({
    type: LineType,
    nullable: true,
    description: "How to reach the relay, which tells at once when something is new.",
    extensions: allow("member"),
    args: { at: t.arg({ type: PlaceInput, required: true }) },
    resolve: (_, _args, context) => service.openLine(inside(context)),
  }),
  chat: t.field({
    type: ChatType,
    extensions: allow("member"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
      before: t.arg.id(),
    },
    resolve: (_, args, context) =>
      service.loadChat(inside(context), check(id, args.id), readBefore(args.before)),
  }),
  chatKeys: t.field({
    type: MyKeysOnDevicesType,
    extensions: allow("member"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      known: t.arg.idList({
        required: true,
        description: "The devices that this browser is, for everybody who used it.",
      }),
    },
    resolve: (_, args, context) =>
      keys.loadKeys(inside(context), check(z.array(id).max(50), args.known)),
  }),
  chatAdminKeys: t.field({
    type: [LockedAdminKeyType],
    extensions: allow("member"),
    args: { at: t.arg({ type: PlaceInput, required: true }) },
    resolve: (_, _args, context) => superAdmin.listAdminKeys(inside(context)),
  }),
  allChats: t.field({
    type: [OverviewType],
    description: "Only for the owner: which chats there are, not what is in them.",
    extensions: allow("member"),
    args: { at: t.arg({ type: PlaceInput, required: true }) },
    resolve: (_, _args, context) => superAdmin.listAllChats(inside(context)),
  }),
  openedChat: t.field({
    type: OpenedType,
    extensions: allow("member"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
      before: t.arg.id(),
    },
    resolve: (_, args, context) =>
      superAdmin.readAsAdmin(
        inside(context),
        check(id, args.id),
        readBefore(args.before)
      ),
  }),
}))

builder.mutationFields((t) => ({
  startChatDevice: t.id({
    description: "Starts the chat on a device that has not been here before.",
    extensions: allow("member"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      values: t.arg({ type: NewDeviceInput, required: true }),
    },
    resolve: (_, args, context) =>
      keys.startDevice(inside(context), check(newDeviceSchema, args.values)),
  }),
  shareChatKeys: t.boolean({
    description: "Gives older keys to another device of the same person.",
    extensions: allow("member"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      deviceId: t.arg.id({ required: true }),
      copies: t.arg({ type: [KeyCopyInput], required: true }),
    },
    resolve: async (_, { deviceId, copies }, context) => {
      await keys.shareKeys(inside(context), check(sharedKeysSchema, { deviceId, copies }))
      return true
    },
  }),
  setChatPin: t.boolean({
    description: "The first PIN, or a new one. The PIN itself is never sent.",
    extensions: allow("member", { proof: true }),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      values: t.arg({ type: NewPinInput, required: true }),
    },
    resolve: async (_, args, context) => {
      await keys.setPin(inside(context), check(newPinSchema, args.values))
      return true
    },
  }),
  removeChatPin: t.boolean({
    extensions: allow("member", { proof: true }),
    args: { at: t.arg({ type: PlaceInput, required: true }) },
    resolve: async (_, _args, context) => {
      await keys.removePin(inside(context))
      return true
    },
  }),
  checkChatPin: t.boolean({
    extensions: allow("member"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      proof: t.arg.string({ required: true }),
    },
    resolve: async (_, args, context) => {
      await keys.checkPin(inside(context), check(pinProofSchema, args.proof))
      return true
    },
  }),
  openChatPin: t.field({
    type: OpenedPinType,
    extensions: allow("member"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      proof: t.arg.string({ required: true }),
    },
    resolve: (_, args, context) =>
      keys.openPin(inside(context), check(pinProofSchema, args.proof)),
  }),
  lockWholeChat: t.boolean({
    extensions: allow("member"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      on: t.arg.boolean({ required: true }),
    },
    resolve: async (_, { on }, context) => {
      await keys.lockAll(inside(context), on)
      return true
    },
  }),
  startChat: t.id({
    extensions: allow("member"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      personId: t.arg.id({ required: true }),
    },
    resolve: (_, args, context) =>
      service.startDirect(inside(context), check(id, args.personId)),
  }),
  saveChatKey: t.boolean({
    extensions: allow("member"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
      values: t.arg({ type: NewKeyInput, required: true }),
    },
    resolve: async (_, args, context) => {
      await service.saveChatKey(
        inside(context),
        check(id, args.id),
        check(newChatKeySchema, args.values)
      )
      return true
    },
  }),
  planMeeting: t.id({
    extensions: allow("member"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      values: t.arg({ type: MeetingInput, required: true }),
      people: t.arg.idList({ required: true }),
    },
    resolve: (_, args, context) => {
      const values = check(meetingSchema, args.values)
      const people = check(meetingPeople(values.isOpen), args.people)
      return meetings.planMeeting(inside(context), values, people)
    },
  }),
  changeMeeting: t.boolean({
    extensions: allow("member"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
      values: t.arg({ type: MeetingInput, required: true }),
    },
    resolve: async (_, args, context) => {
      await meetings.changeMeeting(
        inside(context),
        check(id, args.id),
        check(meetingSchema, args.values)
      )
      return true
    },
  }),
  cancelMeeting: t.boolean({
    extensions: allow("member"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
    },
    resolve: async (_, args, context) => {
      await meetings.cancelMeeting(inside(context), check(id, args.id))
      return true
    },
  }),
  joinMeeting: t.boolean({
    description: "Comes in with the link of an open meeting.",
    extensions: allow("member"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
    },
    resolve: async (_, args, context) => {
      await meetings.joinByLink(inside(context), check(id, args.id))
      return true
    },
  }),
  startChatRoom: t.field({
    type: RoomTicketType,
    extensions: allow("member"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      chatId: t.arg.id({ required: true }),
    },
    resolve: (_, args, context) =>
      rooms.startRoom(inside(context), check(id, args.chatId)),
  }),
  joinChatRoom: t.field({
    type: RoomTicketType,
    extensions: allow("member"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
    },
    resolve: (_, args, context) => rooms.joinRoom(inside(context), check(id, args.id)),
  }),
  startChatFile: t.field({
    type: FileTicketType,
    extensions: allow("member"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      chatId: t.arg.id({ required: true }),
      bytes: t.arg.int({ required: true }),
    },
    resolve: (_, args, context) =>
      files.startFile(
        inside(context),
        check(id, args.chatId),
        check(sealedBytes, args.bytes)
      ),
  }),
  sendChatMessage: t.boolean({
    extensions: allow("member"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
      values: t.arg({ type: NewMessageInput, required: true }),
    },
    resolve: async (_, args, context) => {
      await service.sendMessage(
        inside(context),
        check(id, args.id),
        check(newMessageSchema, args.values)
      )
      return true
    },
  }),
  ringPerson: t.boolean({
    description: "Shows a notification of the call on phones where the app is closed.",
    extensions: allow("member"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
      video: t.arg.boolean({ required: true }),
    },
    resolve: async (_, args, context) => {
      await service.ringPerson(inside(context), check(id, args.id), args.video)
      return true
    },
  }),
  editChatMessage: t.boolean({
    extensions: allow("member"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
      values: t.arg({ type: SealedInput, required: true }),
    },
    resolve: async (_, args, context) => {
      await service.editMessage(
        inside(context),
        check(id, args.id),
        check(sealedAgainSchema, args.values)
      )
      return true
    },
  }),
  reactToChatMessage: t.boolean({
    description: "Without values it takes the reaction away.",
    extensions: allow("member"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
      values: t.arg({ type: SealedInput }),
    },
    resolve: async (_, args, context) => {
      await service.react(
        inside(context),
        check(id, args.id),
        args.values ? check(sealedAgainSchema, args.values) : null
      )
      return true
    },
  }),
  saveChatWordRules: t.boolean({
    description: "Only for the owner.",
    extensions: allow("member"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      rules: t.arg({ type: WordRulesInput, required: true }),
    },
    resolve: async (_, args, context) => {
      await words.saveWordRules(inside(context), check(wordRulesSchema, args.rules))
      return true
    },
  }),
  reportChatMessage: t.boolean({
    description: "Shows one message to the owner.",
    extensions: allow("member"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
      reason: t.arg.string({ required: true }),
    },
    resolve: async (_, args, context) => {
      await words.reportMessage(
        inside(context),
        check(id, args.id),
        check(z.enum(REPORT_REASONS), args.reason)
      )
      return true
    },
  }),
  finishChatReport: t.boolean({
    description: "Only for the owner.",
    extensions: allow("member"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
    },
    resolve: async (_, args, context) => {
      await words.finishReport(inside(context), check(id, args.id))
      return true
    },
  }),
  stopChatWriting: t.boolean({
    description: "Only for the owner. Without days the person may write again.",
    extensions: allow("member"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      personId: t.arg.id({ required: true }),
      days: t.arg.int(),
    },
    resolve: async (_, args, context) => {
      await words.stopWriting(
        inside(context),
        check(id, args.personId),
        check(stopDaysSchema.nullish(), args.days) ?? null
      )
      return true
    },
  }),
  arrangeChat: t.boolean({
    extensions: allow("member"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
      pinned: t.arg.boolean({ required: true }),
      muted: t.arg.boolean({ required: true }),
      locked: t.arg.boolean({ required: true }),
    },
    resolve: async (_, { pinned, muted, locked, ...args }, context) => {
      await service.arrangeChat(inside(context), check(id, args.id), {
        pinned,
        muted,
        locked,
      })
      return true
    },
  }),
  startStatus: t.id({
    description: "The chat in which this person shows their day.",
    extensions: allow("member"),
    args: { at: t.arg({ type: PlaceInput, required: true }) },
    resolve: (_, _args, context) => community.myStatusChat(inside(context)),
  }),
  switchCommunity: t.boolean({
    description: "Only for the owner.",
    extensions: allow("member"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      on: t.arg.boolean({ required: true }),
    },
    resolve: async (_, { on }, context) => {
      await community.switchCommunity(inside(context), on)
      return true
    },
  }),
  setAvailability: t.boolean({
    extensions: allow("member"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      availability: t.arg.string({ required: true }),
      minutes: t.arg.int(),
    },
    resolve: async (_, { availability, minutes }, context) => {
      await community.setAvailability(
        inside(context),
        check(availabilitySchema, { availability, minutes: minutes ?? null })
      )
      return true
    },
  }),
  createChatGroup: t.id({
    extensions: allow("member"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      name: t.arg.string({ required: true }),
      people: t.arg.idList({ required: true }),
    },
    resolve: (_, args, context) =>
      groups.createGroup(
        inside(context),
        check(groupNameSchema, args.name),
        check(groupPeopleSchema, args.people)
      ),
  }),
  renameChatGroup: t.boolean({
    extensions: allow("member"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
      name: t.arg.string({ required: true }),
    },
    resolve: async (_, args, context) => {
      await groups.renameGroup(
        inside(context),
        check(id, args.id),
        check(groupNameSchema, args.name)
      )
      return true
    },
  }),
  addToChatGroup: t.boolean({
    extensions: allow("member"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
      people: t.arg.idList({ required: true }),
    },
    resolve: async (_, args, context) => {
      await groups.addToGroup(
        inside(context),
        check(id, args.id),
        check(groupPeopleSchema, args.people)
      )
      return true
    },
  }),
  takeFromChatGroup: t.boolean({
    description: "An admin takes somebody out. With one's own id it means leaving.",
    extensions: allow("member"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
      personId: t.arg.id({ required: true }),
    },
    resolve: async (_, args, context) => {
      await groups.takeFromGroup(
        inside(context),
        check(id, args.id),
        check(id, args.personId)
      )
      return true
    },
  }),
  setChatGroupAdmin: t.boolean({
    extensions: allow("member"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
      personId: t.arg.id({ required: true }),
      isAdmin: t.arg.boolean({ required: true }),
    },
    resolve: async (_, args, context) => {
      await groups.setGroupAdmin(
        inside(context),
        check(id, args.id),
        check(id, args.personId),
        args.isAdmin
      )
      return true
    },
  }),
  saveChatAbout: t.boolean({
    extensions: allow("member"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      about: t.arg.string({ required: true }),
    },
    resolve: async (_, args, context) => {
      await profiles.saveAbout(inside(context), check(aboutSchema, args.about))
      return true
    },
  }),
  removeChatPhoto: t.boolean({
    extensions: allow("member"),
    args: { at: t.arg({ type: PlaceInput, required: true }) },
    resolve: async (_, _args, context) => {
      await profiles.savePhoto(inside(context), null)
      return true
    },
  }),
  deleteChatMessage: t.boolean({
    extensions: allow("member"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
    },
    resolve: async (_, args, context) => {
      await service.deleteMessage(inside(context), check(id, args.id))
      return true
    },
  }),
  markChatRead: t.boolean({
    extensions: allow("member"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
      to: t.arg.id({ required: true }),
    },
    resolve: async (_, args, context) => {
      await service.markRead(inside(context), check(id, args.id), check(id, args.to))
      return true
    },
  }),
  switchChatOn: t.boolean({
    description:
      "Only for the owner, whose device does it by itself. Changes nothing later.",
    extensions: allow("member"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      values: t.arg({ type: AdminKeyInput, required: true }),
    },
    resolve: async (_, args, context) => {
      await superAdmin.switchChatOn(inside(context), check(adminKeySchema, args.values))
      return true
    },
  }),
  saveChatAdminKey: t.boolean({
    description: "Only for the owner. A new key in place of one that they lost.",
    extensions: allow("member", { proof: true }),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      values: t.arg({ type: AdminKeyInput, required: true }),
    },
    resolve: async (_, args, context) => {
      await superAdmin.saveAdminKey(inside(context), check(adminKeySchema, args.values))
      return true
    },
  }),
  openChatAsAdmin: t.boolean({
    description:
      "Only for the owner. Writes who opened which chat, and why, in the history.",
    extensions: allow("member", { proof: true }),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
      reason: t.arg.string({ required: true }),
    },
    resolve: async (_, args, context) => {
      await superAdmin.openAsAdmin(
        inside(context),
        check(id, args.id),
        check(openingReasonSchema, args.reason)
      )
      return true
    },
  }),
}))
