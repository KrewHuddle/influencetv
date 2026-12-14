sub init()
    m.rows = m.top.findNode("rows")
    m.heroArt = m.top.findNode("heroArt")
    m.heroTitle = m.top.findNode("heroTitle")
    m.heroMeta = m.top.findNode("heroMeta")
    m.heroDesc = m.top.findNode("heroDesc")
    m.searchBg = m.top.findNode("searchBg")
    m.status = m.top.findNode("status")
    m.searchFocused = false

    m.rows.observeField("rowItemFocused", "onItemFocused")
    m.rows.observeField("rowItemSelected", "onItemSelected")
    m.top.observeField("focusedChild", "onFocusChange")
end sub

sub onContent()
    c = m.top.content
    if c = invalid or c.getChildCount() = 0
        m.status.text = "Couldn't load shows. Check your connection and try again."
        m.status.visible = true
        return
    end if
    m.status.visible = false
    m.rows.content = c
    m.rows.setFocus(true)
    showHero(c.getChild(0).getChild(0))
end sub

sub onFocusChange()
    ' When the screen gets focus back (e.g. after the player closes), put it where it was.
    if m.top.hasFocus() and not m.searchFocused then m.rows.setFocus(true)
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
    ' Meta and description sit right under the title (one or two lines).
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
    s = m.rows.rowItemSelected
    if s = invalid or m.rows.content = invalid then return
    row = m.rows.content.getChild(s[0])
    if row = invalid then return
    item = row.getChild(s[1])
    if item <> invalid then m.top.selected = item
end sub

sub setSearchFocus(on as Boolean)
    m.searchFocused = on
    if on
        m.searchBg.color = "0xE91E8CFF"
        m.top.setFocus(true)
    else
        m.searchBg.color = "0xFFFFFF22"
        m.rows.setFocus(true)
    end if
end sub

function onKeyEvent(key as String, press as Boolean) as Boolean
    if not press then return false
    if m.searchFocused
        if key = "OK"
            m.top.searchRequested = true
            return true
        else if key = "down"
            setSearchFocus(false)
            return true
        end if
        return key = "up" or key = "left" or key = "right"
    end if
    if key = "up"
        ' RowList hands "up" to us only from its first row.
        setSearchFocus(true)
        return true
    else if key = "options"
        m.top.searchRequested = true
        return true
    end if
    return false
end function
