sub init()
    m.art = m.top.findNode("art")
    m.title = m.top.findNode("title")
    m.meta = m.top.findNode("meta")
    m.desc = m.top.findNode("desc")
    m.playButton = m.top.findNode("playButton")
    m.grid = m.top.findNode("grid")
    m.empty = m.top.findNode("empty")
    m.onButton = false

    m.grid.observeField("itemSelected", "onPicked")
    m.playButton.observeField("buttonSelected", "onPlayPressed")
    m.top.observeField("focusedChild", "onFocusChange")
end sub

sub onContent()
    c = m.top.content
    if c = invalid then return
    m.art.uri = c.HDPosterUrl
    m.title.text = c.title
    n = c.getChildCount()
    isShow = c.kind = "show"
    if isShow
        label = " episodes"
        if n = 1 then label = " episode"
        m.meta.text = n.ToStr() + label
    else
        label = " videos"
        if n = 1 then label = " video"
        m.meta.text = n.ToStr() + label
    end if
    m.desc.text = c.description

    titleH = m.title.boundingRect().height
    if titleH < 60 then titleH = 60
    y = 80 + titleH + 16
    m.meta.translation = [96, y]
    m.desc.translation = [96, y + 48]
    descH = 0
    if m.desc.text <> "" then descH = m.desc.boundingRect().height + 24
    m.playButton.translation = [96, y + 48 + descH]

    m.empty.visible = n = 0
    m.grid.content = c
    m.playButton.visible = isShow and n > 0
    if m.playButton.visible
        m.playButton.text = playLabel()
        m.onButton = true
    else
        m.onButton = false
    end if
    focusDefault()
end sub

' "Resume Ep 3" when an episode is part-watched, otherwise "Play Ep 1".
function playLabel() as String
    i = resumeIndex()
    c = m.top.content
    ep = c.getChild(i)
    if ResumePosition(ep.itemId) > 0 then return "Resume"
    return "Play"
end function

' The newest part-watched episode, else the first.
function resumeIndex() as Integer
    c = m.top.content
    for i = 0 to c.getChildCount() - 1
        if ResumePosition(c.getChild(i).itemId) > 0 then return i
    end for
    return 0
end function

sub focusDefault()
    if m.onButton and m.playButton.visible
        m.playButton.setFocus(true)
    else if m.top.content <> invalid and m.top.content.getChildCount() > 0
        m.grid.setFocus(true)
    else
        m.top.setFocus(true)
    end if
end sub

sub onFocusChange()
    if m.top.hasFocus() then focusDefault()
end sub

sub onPlayPressed()
    playAt(resumeIndex())
end sub

sub onPicked()
    playAt(m.grid.itemSelected)
end sub

sub playAt(index as Integer)
    c = m.top.content
    if c = invalid or index < 0 or index >= c.getChildCount() then return
    m.top.play = { list: c, index: index }
end sub

function onKeyEvent(key as String, press as Boolean) as Boolean
    if not press then return false
    if key = "up" and m.grid.isInFocusChain() and m.playButton.visible
        m.onButton = true
        m.playButton.setFocus(true)
        return true
    else if key = "down" and m.playButton.hasFocus() and m.grid.content <> invalid
        m.onButton = false
        m.grid.setFocus(true)
        return true
    end if
    return false
end function
