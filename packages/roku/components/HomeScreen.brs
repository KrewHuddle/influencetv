sub init()
    m.rows = m.top.findNode("rows")
    m.heroArt = m.top.findNode("heroArt")
    m.heroKicker = m.top.findNode("heroKicker")
    m.heroTitle = m.top.findNode("heroTitle")
    m.heroMeta = m.top.findNode("heroMeta")
    m.heroDesc = m.top.findNode("heroDesc")
    m.watchNow = m.top.findNode("watchNow")
    m.watchNowText = m.top.findNode("watchNowText")
    m.status = m.top.findNode("status")
    m.clock = m.top.findNode("clock")
    m.clockTimer = m.top.findNode("clockTimer")

    m.navFocused = false
    buildNav()

    m.rows.observeField("rowItemFocused", "onItemFocused")
    m.rows.observeField("rowItemSelected", "onItemSelected")
    m.top.observeField("focusedChild", "onFocusChange")
    m.clockTimer.observeField("fire", "updateClock")
    m.clockTimer.control = "start"
    updateClock()
end sub

' ---------- top menu ----------

sub buildNav()
    m.navItems = [
        { label: "Home", section: "top" },
        { label: "Live TV", section: "live" },
        { label: "Shows", section: "category" },
        { label: "Channels", section: "channels" },
        { label: "Search", section: "search" }
    ]
    nav = m.top.findNode("nav")
    x = 0
    m.navNodes = []
    for each it in m.navItems
        g = CreateObject("roSGNode", "Group")
        g.translation = [x, 0]
        pill = CreateObject("roSGNode", "Poster")
        pill.uri = "pkg:/images/pill_dim.9.png"
        pill.visible = false
        lbl = CreateObject("roSGNode", "Label")
        lbl.font = "font:MediumSystemFont"
        lbl.text = it.label
        lbl.color = "0xB8B8C8FF"
        w = lbl.boundingRect().width + 48
        if w < 120 then w = 120
        pill.width = w
        pill.height = 56
        lbl.width = w
        lbl.height = 56
        lbl.horizAlign = "center"
        lbl.vertAlign = "center"
        bar = CreateObject("roSGNode", "Rectangle")
        bar.color = "0xE91E8CFF"
        bar.width = w - 48
        bar.height = 4
        bar.translation = [24, 58]
        bar.visible = false
        g.appendChild(pill)
        g.appendChild(lbl)
        g.appendChild(bar)
        nav.appendChild(g)
        m.navNodes.push({ pill: pill, label: lbl, bar: bar })
        x = x + w + 8
    end for
    m.navIndex = 0
    m.activeSection = 0
    paintNav()
end sub

sub paintNav()
    for i = 0 to m.navNodes.Count() - 1
        n = m.navNodes[i]
        focused = m.navFocused and i = m.navIndex
        n.pill.visible = focused
        n.bar.visible = i = m.activeSection
        if focused or i = m.activeSection
            n.label.color = "0xFFFFFFFF"
        else
            n.label.color = "0xB8B8C8FF"
        end if
    end for
end sub

sub focusNav(on as Boolean)
    m.navFocused = on
    if on
        m.navIndex = m.activeSection
        m.top.setFocus(true)
    else
        m.rows.setFocus(true)
    end if
    paintNav()
end sub

' Menu choice: jump to that part of Home, or open Search.
sub chooseNav()
    it = m.navItems[m.navIndex]
    if it.section = "search"
        m.top.searchRequested = true
        return
    end if
    m.activeSection = m.navIndex
    row = 0
    if it.section <> "top" then row = findSection(it.section)
    if row >= 0 and m.rows.content <> invalid then m.rows.jumpToItem = row
    focusNav(false)
end sub

function findSection(section as String) as Integer
    c = m.rows.content
    if c = invalid then return -1
    for i = 0 to c.getChildCount() - 1
        if c.getChild(i).section = section then return i
    end for
    return -1
end function

' The menu underline follows the row the viewer is in.
sub syncSectionFromRow(rowIndex as Integer)
    c = m.rows.content
    if c = invalid then return
    r = c.getChild(rowIndex)
    if r = invalid then return
    s = r.section
    idx = 0
    for i = 0 to m.navItems.Count() - 1
        if m.navItems[i].section = s then idx = i
    end for
    if idx <> m.activeSection
        m.activeSection = idx
        paintNav()
    end if
end sub

sub updateClock()
    d = CreateObject("roDateTime")
    d.ToLocalTime()
    h = d.GetHours()
    mi = d.GetMinutes()
    ampm = "AM"
    if h >= 12 then ampm = "PM"
    h12 = h mod 12
    if h12 = 0 then h12 = 12
    mm = mi.ToStr()
    if mi < 10 then mm = "0" + mm
    m.clock.text = h12.ToStr() + ":" + mm + " " + ampm
end sub

' ---------- content ----------

sub onContent()
    c = m.top.content
    if c = invalid or c.getChildCount() = 0
        m.status.text = "Couldn't load shows. Check your connection and try again."
        m.status.visible = true
        focusNav(true)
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
    if not m.navFocused and m.top.isInFocusChain() then m.rows.setFocus(true)
    f = m.rows.rowItemFocused
    if f <> invalid and f.Count() = 2 and c.getChild(f[0]) <> invalid
        showHero(c.getChild(f[0]).getChild(f[1]))
    else
        showHero(c.getChild(0).getChild(0))
    end if
end sub

' When the screen gets focus back (after the player or another screen closes),
' return it to where the viewer was.
sub onFocusChange()
    if not m.top.hasFocus() then return
    if m.navFocused or m.rows.content = invalid
        m.navFocused = true
        paintNav()
    else
        m.rows.setFocus(true)
    end if
end sub

sub onItemFocused()
    f = m.rows.rowItemFocused
    if f = invalid or m.rows.content = invalid then return
    row = m.rows.content.getChild(f[0])
    if row = invalid then return
    syncSectionFromRow(f[0])
    showHero(row.getChild(f[1]))
end sub

sub showHero(item as Dynamic)
    if item = invalid then return
    m.watchNow.visible = true
    m.heroArt.uri = item.HDPosterUrl
    m.heroTitle.text = item.title
    m.heroMeta.text = item.shortDescriptionLine2
    m.heroDesc.text = item.description
    if item.kind = "live"
        m.heroKicker.text = "LIVE NOW  ·  CH " + item.chNumber.ToStr()
        m.heroDesc.text = ""
        m.watchNowText.text = "OK  Watch Live"
    else if item.kind = "show"
        m.heroKicker.text = "SHOW"
        m.watchNowText.text = "OK  Episodes"
    else if item.kind = "channel"
        m.heroKicker.text = "CHANNEL"
        m.watchNowText.text = "OK  Browse"
    else if item.kind = "event"
        m.heroKicker.text = "HAGGLE TV EVENT  ·  " + item.whenText
        m.watchNowText.text = "OK  How to RSVP"
    else
        m.heroKicker.text = "ON DEMAND"
        m.watchNowText.text = "OK  Watch Now"
        if item.progress > 0.02 then m.watchNowText.text = "OK  Resume"
    end if
    ' Stack meta, description and button under the title.
    titleH = m.heroTitle.boundingRect().height
    if titleH < 60 then titleH = 60
    y = 232 + titleH + 12
    m.heroMeta.translation = [96, y]
    y = y + 42
    m.heroDesc.translation = [96, y]
    if m.heroDesc.text <> "" then y = y + m.heroDesc.boundingRect().height + 22
    if y > 500 then y = 500
    m.watchNow.translation = [96, y]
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

' ---------- keys ----------

function onKeyEvent(key as String, press as Boolean) as Boolean
    if not press then return false
    if m.navFocused
        if key = "left"
            if m.navIndex > 0 then m.navIndex = m.navIndex - 1
            paintNav()
        else if key = "right"
            if m.navIndex < m.navItems.Count() - 1 then m.navIndex = m.navIndex + 1
            paintNav()
        else if key = "OK"
            chooseNav()
        else if key = "down"
            if m.rows.content <> invalid then focusNav(false)
        else if key = "back"
            return false
        end if
        return true
    end if
    if key = "up" and m.rows.isInFocusChain()
        ' RowList passes "up" to us only from its first row.
        focusNav(true)
        return true
    else if key = "options"
        m.top.searchRequested = true
        return true
    end if
    return false
end function
