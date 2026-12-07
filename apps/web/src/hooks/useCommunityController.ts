import { useEffect } from "react";
import type { ClientConnection } from "../api";
import type { ShowAppToast } from "../app/app-state";
import type { AppView } from "../lib/app-models";
import { useCommunities } from "./useCommunities";
import { useCommunityChat } from "./useCommunityChat";

export function useCommunityController(input: {
  connection: ClientConnection | null;
  accountScopeKey: string | null;
  currentUserId: string | null;
  setView: (view: AppView) => void;
  showToast: ShowAppToast;
}) {
  const communities = useCommunities({
    connection: input.connection,
    accountScopeKey: input.accountScopeKey,
  });
  const chat = useCommunityChat({
    connection: input.connection,
    preview: communities.preview,
    currentUserId: input.currentUserId,
    membershipVersion: communities.membershipVersion,
  });
  const notification = chat.incomingNotification;
  const communityItems = communities.items;
  const communityChannels = chat.channels;
  const selectCommunity = communities.selectCommunity;
  const selectChannel = chat.selectChannel;
  const dismissIncomingNotification = chat.dismissIncomingNotification;
  const { setView, showToast } = input;
  useEffect(() => {
    if (!notification) return;
    const community = communityItems.find((item) => item.id === notification.communityId);
    const channel = communityChannels.find((item) => item.id === notification.channelId);
    showToast(
      `${community?.displayName ?? "Community"}, #${channel?.displayName ?? "channel"}: ${notification.message.body.slice(0, 120) || "New message"}`,
      "info",
      {
        actionLabel: "View",
        onAction: () => {
          selectCommunity(notification.communityId);
          selectChannel(notification.channelId);
          setView("community");
        },
      },
    );
    dismissIncomingNotification();
  }, [
    communityChannels,
    communityItems,
    dismissIncomingNotification,
    notification,
    selectChannel,
    selectCommunity,
    setView,
    showToast,
  ]);

  return {
    communities,
    chat,
    view: { communities, chat, currentUserId: input.currentUserId },
  };
}
