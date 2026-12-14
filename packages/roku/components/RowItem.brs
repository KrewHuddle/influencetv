sub init()
    m.poster = m.top.findNode("poster")
    m.title = m.top.findNode("title")
    m.badge = m.top.findNode("badge")
    m.badgeText = m.top.findNode("badgeText")
end sub

sub onSize()
    w = m.top.width
    h = m.top.height
    if w <= 0 or h <= 0 then return
    m.poster.width = w
    m.poster.height = h - 56
    ' Decode artwork at tile size (saves memory on 720p Rokus like the Express).
    m.poster.loadWidth = w
    m.poster.loadHeight = h - 56
    m.title.width = w
    m.title.translation = [0, h - 48]
end sub

sub onContent()
    c = m.top.itemContent
    if c = invalid then return
    m.poster.uri = c.HDPosterUrl
    m.title.text = c.title
    m.badge.visible = c.kind = "live"
end sub

sub onFocus()
    p = m.top.focusPercent
    m.title.color = "0xFFFFFFFF"
    if p < 0.5 then m.title.color = "0xB8B8C8FF"
end sub
