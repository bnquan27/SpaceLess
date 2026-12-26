# Discovery

## Sub-features

Save interests, preview and join a published channel, and find people through shared public channels.

## How to get to it (user POV)

On first sign-in, check the “Để bắt đầu...” dialog. Select Công nghệ and choose Khám phá kênh. Bỏ qua saves an empty choice for subsequent sessions. Open Xem trước on Rust Viet Nam and choose Tham gia kênh. Return to Khám phá to see Gợi ý kết bạn. Returning users can edit interests in Sở thích và quyền riêng tư.

## Driving it with GPUI

Run Doctor before each journey.

    node desktop/.agents/skills/verify/local.mjs discovery
    node desktop/.agents/skills/verify/local.mjs social

In discovery, compare viewer-home.png, interests.png, published.png, preview.png and joined.png. Check the image and avatar on Rust Viet Nam, the fallback covers on the other two cards, and descending membership counts of 4, 3 and 3. Require the Công nghệ match, a preview without chat history, and the new channel in the sidebar after joining. Check discovery.json for the matching channel ID, actual impression, preview, attributed join and current membership. The joined channel must disappear from the feed and Thanh Binh must rank first with two shared channels.

Check returning-home.png for the absence of the onboarding dialog and grid.png for the regular discovery grid with the two remaining channels.

In social, compare discover.png and feed.png. Check social.json for Công nghệ and suggestions.png for Thanh Binh with one shared public channel.

## Gotchas

The two runs have independent accounts. Studio is public and unpublished. The discovery fixture uses the owner API to verify rejection before 24 hours, sets the creation time to 25 hours ago in isolated PostgreSQL and publishes through the API. This does not exercise the owner settings UI. In social, neither account has joined any other channel. An empty channel feed is expected there.
