sub init()
    m.keyboard = m.top.findNode("keyboard")
    m.grid = m.top.findNode("grid")
    m.hint = m.top.findNode("hint")
    m.debounce = m.top.findNode("debounce")

    m.keyboard.observeField("text", "onTyped")
    m.debounce.observeField("fire", "onDebounce")
    m.grid.observeField("itemSelected", "onPicked")
    m.top.observeField("focusedChild", "onFocusChange")
end sub

sub onFocusChange()
    if m.top.hasFocus() then m.keyboard.setFocus(true)
end sub

sub onTyped()
    m.debounce.control = "stop"
    m.debounce.control = "start"
end sub

sub onDebounce()
    q = m.keyboard.text.Trim()
    if Len(q) < 2
        m.grid.content = invalid
        m.hint.text = "Type to search shows across the network."
        m.hint.visible = true
        return
    end if
    if m.grid.content = invalid
        m.hint.text = "Searching..."
        m.hint.visible = true
    end if
    m.top.query = q
end sub

sub onResults()
    r = m.top.results
    if r = invalid
        m.hint.text = "Search isn't working right now. Try again in a moment."
        m.hint.visible = true
        return
    end if
    row = r.getChild(0)
    if row = invalid or row.getChildCount() = 0
        m.grid.content = invalid
        m.hint.text = "No shows found for " + Chr(34) + m.keyboard.text.Trim() + Chr(34) + "."
        m.hint.visible = true
        return
    end if
    m.hint.visible = false
    m.grid.content = row
end sub

sub onPicked()
    if m.grid.content = invalid then return
    item = m.grid.content.getChild(m.grid.itemSelected)
    if item <> invalid then m.top.selected = item
end sub

function onKeyEvent(key as String, press as Boolean) as Boolean
    if not press then return false
    if key = "right" and m.keyboard.isInFocusChain() and m.grid.content <> invalid
        m.grid.setFocus(true)
        return true
    else if key = "left" and m.grid.hasFocus()
        m.keyboard.setFocus(true)
        return true
    end if
    return false
end function
