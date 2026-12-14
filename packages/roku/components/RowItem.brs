sub init()
    m.poster = m.top.findNode("poster")
    m.fallback = m.top.findNode("fallback")
    m.fallbackTitle = m.top.findNode("fallbackTitle")
    m.title = m.top.findNode("title")
    m.badge = m.top.findNode("badge")
    m.progressBg = m.top.findNode("progressBg")
    m.progressFill = m.top.findNode("progressFill")
    m.poster.observeField("loadStatus", "onLoadStatus")
    ' MarkupGrid doesn't set width/height; RowList does.
    m.w = 400
    m.h = 280
    layout()
end sub

sub onSize()
    if m.top.width > 0 then m.w = m.top.width
    if m.top.height > 0 then m.h = m.top.height
    layout()
end sub

sub layout()
    artH = m.h - 56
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
    m.title.width = m.w
    m.title.translation = [0, m.h - 48]
    updateProgress()
end sub

sub onContent()
    c = m.top.itemContent
    if c = invalid then return
    m.title.text = c.title
    m.fallbackTitle.text = c.title
    m.badge.visible = c.kind = "live"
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
    m.title.color = "0xFFFFFFFF"
    if p < 0.5 then m.title.color = "0xB8B8C8FF"
end sub
