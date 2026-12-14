sub init()
    m.card = m.top.findNode("card")
    m.poster = m.top.findNode("poster")
    m.fallback = m.top.findNode("fallback")
    m.fallbackTitle = m.top.findNode("fallbackTitle")
    m.title = m.top.findNode("title")
    m.subtitle = m.top.findNode("subtitle")
    m.liveBadge = m.top.findNode("liveBadge")
    m.chBadge = m.top.findNode("chBadge")
    m.chText = m.top.findNode("chText")
    m.progressBg = m.top.findNode("progressBg")
    m.progressFill = m.top.findNode("progressFill")
    m.poster.observeField("loadStatus", "onLoadStatus")
    ' MarkupGrid doesn't set width/height; RowList does.
    m.w = 384
    m.h = 290
    layout()
end sub

sub onSize()
    if m.top.width > 0 then m.w = m.top.width
    if m.top.height > 0 then m.h = m.top.height
    layout()
end sub

sub layout()
    artH = m.h - 74
    for each p in [m.poster, m.fallback]
        p.width = m.w
        p.height = artH
    end for
    ' Decode artwork at tile size (saves memory on 720p Rokus like the Express).
    m.poster.loadWidth = m.w
    m.poster.loadHeight = artH
    m.fallbackTitle.width = m.w - 40
    m.fallbackTitle.height = artH
    m.fallbackTitle.translation = [20, 0]
    m.progressBg.width = m.w
    m.progressBg.translation = [0, artH - 8]
    m.chBadge.translation = [m.w - 92, 12]
    ' Grow from the centre of the artwork when focused.
    m.card.scaleRotateCenter = [m.w / 2, artH / 2]
    m.title.width = m.w
    m.title.translation = [0, artH + 12]
    m.subtitle.width = m.w
    m.subtitle.translation = [0, artH + 44]
    updateProgress()
end sub

sub onContent()
    c = m.top.itemContent
    if c = invalid then return
    m.title.text = c.title
    m.subtitle.text = c.shortDescriptionLine2
    m.fallbackTitle.text = c.title
    isLive = c.kind = "live"
    m.liveBadge.visible = isLive
    m.chBadge.visible = false
    if isLive and c.chNumber <> invalid and c.chNumber > 0
        m.chText.text = "CH " + c.chNumber.ToStr()
        m.chBadge.visible = true
    end if
    if c.HDPosterUrl = invalid or c.HDPosterUrl = ""
        showFallback(true)
        m.poster.uri = ""
    else
        showFallback(false)
        m.poster.uri = c.HDPosterUrl
    end if
    updateProgress()
end sub

sub onLoadStatus()
    if m.poster.loadStatus = "failed" then showFallback(true)
end sub

' Missing or broken artwork: branded background with the title on it.
sub showFallback(on as Boolean)
    m.fallback.visible = on
    m.fallbackTitle.visible = on
    m.poster.visible = not on
end sub

sub updateProgress()
    c = m.top.itemContent
    p = 0
    if c <> invalid and c.progress <> invalid then p = c.progress
    if p > 0.02 and p < 0.98
        m.progressBg.visible = true
        m.progressFill.width = Int(m.w * p)
    else
        m.progressBg.visible = false
    end if
end sub

sub onFocus()
    p = m.top.focusPercent
    s = 1 + 0.05 * p
    m.card.scale = [s, s]
    if p > 0.5
        m.title.color = "0xFFFFFFFF"
        m.subtitle.color = "0xD8D8E4FF"
    else
        m.title.color = "0xB8B8C8FF"
        m.subtitle.color = "0x8E8EA4FF"
    end if
end sub
