sub init()
    m.rows = m.top.findNode("rows")
    m.heroArt = m.top.findNode("heroArt")
    m.heroTitle = m.top.findNode("heroTitle")
    m.heroMeta = m.top.findNode("heroMeta")
    m.heroDesc = m.top.findNode("heroDesc")
    m.searchBtn = m.top.findNode("searchButton")
    m.status = m.top.findNode("status")
    m.onSearch = false

    m.rows.observeField("rowItemFocused", "onItemFocused")
    m.rows.observeField("rowItemSelected", "onItemSelected")
    m.searchBtn.observeField("buttonSelected", "onSearchPressed")
    m.top.observeField("focusedChild", "onFocusChange")
end sub

sub onContent()
    c = m.top.content
    if c = invalid or c.getChildCount() = 0
        m.status.text = "Couldn't load shows. Check your connection and try again."
        m.status.visible = true
        m.searchBtn.setFocus(true)
        m.onSearch = true
        return
    end if
    m.status.visible = false
    prev = m.rows.rowItemFocused
    m.rows.content = c
    ' A refresh keeps the viewer where they were (if that spot still exists).
    if prev <> invalid and prev.Count() = 2 and m.hadContent = true
        row = c.getChild(prev[0])
        if row <> invalid and prev[1] < row.getChildCount() then m.rows.jumpToRowItem = prev
    end if
    m.hadContent = true
    if not m.onSearch and m.top.isInFocusChain() then m.rows.setFocus(true)
    f = m.rows.rowItemFocused
    if f <> invalid and f.Count() = 2 and c.getChild(f[0]) <> invalid
        showHero(c.getChild(f[0]).getChild(f[1]))
    else
        showHero(c.getChild(0).getChild(0))
    end if
end sub

' When the screen gets focus back (e.g. after the player or search closes),
' return it to where the viewer was.
sub onFocusChange()
    if not m.top.hasFocus() then return
    if m.onSearch or m.rows.content = invalid
        m.searchBtn.setFocus(true)
    else
        m.rows.setFocus(true)
    end if
end sub

sub onItemFocused()
    f = m.rows.rowItemFocused
    if f = invalid or m.rows.content = invalid then return
    row = m.rows.content.getChild(f[0])
    if row = invalid then return
    showHero(row.getChild(f[1]))
end sub

sub showHero(item as Dynamic)
    if item = invalid then return
    m.heroArt.uri = item.HDPosterUrl
    m.heroTitle.text = item.title
    if item.kind = "live"
        m.heroMeta.text = "LIVE  " + item.shortDescriptionLine2
        m.heroDesc.text = "Press OK to watch live."
    else
        m.heroMeta.text = item.shortDescriptionLine2
        m.heroDesc.text = item.description
    end if
    titleH = m.heroTitle.boundingRect().height
    if titleH < 60 then titleH = 60
    m.heroMeta.translation = [96, 180 + titleH + 16]
    m.heroDesc.translation = [96, 180 + titleH + 64]
end sub

sub onItemSelected()
    if not m.rows.hasFocus() then return
    s = m.rows.rowItemSelected
    if s = invalid or m.rows.content = invalid then return
    row = m.rows.content.getChild(s[0])
    if row = invalid then return
    item = row.getChild(s[1])
    if item <> invalid then m.top.selected = item
end sub

sub onSearchPressed()
    m.top.searchRequested = true
end sub

function onKeyEvent(key as String, press as Boolean) as Boolean
    if not press then return false
    if key = "up" and m.rows.isInFocusChain()
        ' RowList passes "up" to us only from its first row.
        m.onSearch = true
        m.searchBtn.setFocus(true)
        return true
    else if key = "down" and m.searchBtn.hasFocus() and m.rows.content <> invalid
        m.onSearch = false
        m.rows.setFocus(true)
        return true
    else if key = "options"
        m.top.searchRequested = true
        return true
    end if
    ' Keep left/right on the Search button from leaving the screen.
    if m.searchBtn.hasFocus() and (key = "left" or key = "right" or key = "up") then return true
    return false
end function
